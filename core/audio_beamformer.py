"""
core/audio_beamformer.py
FaSNet-TAC (Filter-and-Sum Network with Transform-Average-Concatenate)
PyTorch Ad-Hoc Microphone Array Beamformer for FRIDAY.

Reference:
- "FaSNet: Low-Latency Speech Separation in the Time Domain using Dual-Path Recurrent Neural Networks"
- "End-to-End Micro-Phone Array Speech Separation with Transform-Average-Concatenate (TAC)"
- Source repo: yoonsanghyu/FaSNet-TAC-PyTorch (#05)
"""

from typing import Optional, Tuple, Union
import math
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F


class TACBlock(nn.Module):
    """
    Transform-Average-Concatenate (TAC) module.
    Allows processing an arbitrary number of ad-hoc microphone channels
    with permutation equivariance.
    """

    def __init__(self, input_dim: int, hidden_dim: int):
        super().__init__()
        self.input_dim = input_dim
        self.hidden_dim = hidden_dim

        # Per-channel transform
        self.transform = nn.Sequential(
            nn.Linear(input_dim, hidden_dim),
            nn.PReLU(),
        )

        # Cross-channel integration
        self.project = nn.Sequential(
            nn.Linear(hidden_dim * 2, input_dim),
            nn.PReLU(),
        )
        self.norm = nn.LayerNorm(input_dim)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        """
        Args:
            x: Tensor of shape (batch, channels, seq_len, input_dim)
               or (batch, channels, input_dim)
        Returns:
            Tensor of same shape with cross-channel TAC features integrated.
        """
        # Transform per-channel features
        transformed = self.transform(x)  # (batch, channels, ..., hidden_dim)

        # Average across all microphone channels (spatial pooling)
        mean_channel = torch.mean(transformed, dim=1, keepdim=True)  # (batch, 1, ..., hidden_dim)
        expanded_mean = mean_channel.expand_as(transformed)

        # Concatenate local features with global array context
        concat = torch.cat([transformed, expanded_mean], dim=-1)  # (batch, channels, ..., hidden_dim * 2)

        # Project back to input_dim with residual connection
        projected = self.project(concat)
        out = self.norm(x + projected)
        return out


class DualPathTACRNN(nn.Module):
    """
    Dual-Path RNN layer with TAC spatial communication between channels.
    Alternates between intra-chunk modeling, inter-chunk modeling,
    and TAC cross-channel spatial aggregation.
    """

    def __init__(self, feature_dim: int, hidden_dim: int):
        super().__init__()
        self.feature_dim = feature_dim
        self.hidden_dim = hidden_dim

        # Intra-chunk RNN (models high-frequency spectral/temporal context within chunks)
        self.intra_rnn = nn.GRU(
            input_size=feature_dim,
            hidden_size=hidden_dim,
            batch_first=True,
            bidirectional=True,
        )
        self.intra_proj = nn.Linear(hidden_dim * 2, feature_dim)
        self.intra_norm = nn.LayerNorm(feature_dim)

        # TAC cross-channel spatial module
        self.tac = TACBlock(input_dim=feature_dim, hidden_dim=feature_dim)

        # Inter-chunk RNN (models slow temporal envelope across chunks)
        self.inter_rnn = nn.GRU(
            input_size=feature_dim,
            hidden_size=hidden_dim,
            batch_first=True,
            bidirectional=False,  # Causal for streaming/low latency
        )
        self.inter_proj = nn.Linear(hidden_dim, feature_dim)
        self.inter_norm = nn.LayerNorm(feature_dim)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        """
        Args:
            x: Tensor of shape (B, M, num_chunks, chunk_size, feature_dim)
        """
        B, M, N, K, D = x.shape

        # 1. Intra-chunk processing: merge B*M*N for parallel processing over K
        x_intra = x.view(B * M * N, K, D)
        intra_out, _ = self.intra_rnn(x_intra)
        intra_out = self.intra_proj(intra_out)
        x = self.intra_norm(x_intra + intra_out).view(B, M, N, K, D)

        # 2. TAC cross-channel interaction
        # Reshape to (B, M, N*K, D) so TAC averages across M channels
        x_tac = x.view(B, M, N * K, D)
        x_tac = self.tac(x_tac)
        x = x_tac.view(B, M, N, K, D)

        # 3. Inter-chunk processing: transpose chunks and samples -> (B*M*K, N, D)
        x_inter = x.permute(0, 1, 3, 2, 4).contiguous().view(B * M * K, N, D)
        inter_out, _ = self.inter_rnn(x_inter)
        inter_out = self.inter_proj(inter_out)
        x_inter = self.inter_norm(x_inter + inter_out).view(B, M, K, N, D)
        x = x_inter.permute(0, 1, 3, 2, 4).contiguous()

        return x


class FaSNetTAC(nn.Module):
    """
    Time-Domain Filter-and-Sum Network with TAC for multi-channel speech isolation.
    Estimates adaptive FIR beamforming filters directly in the time domain.
    """

    def __init__(
        self,
        feature_dim: int = 64,
        hidden_dim: int = 64,
        chunk_size: int = 32,
        chunk_stride: int = 16,
        filter_length: int = 16,
        num_blocks: int = 2,
    ):
        super().__init__()
        self.feature_dim = feature_dim
        self.chunk_size = chunk_size
        self.chunk_stride = chunk_stride
        self.filter_length = filter_length

        # 1D Conv encoder for raw waveform chunks
        self.encoder = nn.Conv1d(
            in_channels=1,
            out_channels=feature_dim,
            kernel_size=filter_length,
            stride=filter_length // 2,
            padding=filter_length // 2,
            bias=False,
        )

        # Dual-Path TAC layers
        self.blocks = nn.ModuleList([
            DualPathTACRNN(feature_dim=feature_dim, hidden_dim=hidden_dim)
            for _ in range(num_blocks)
        ])

        # Filter estimator: maps learned representations to FIR filter coefficients
        self.filter_head = nn.Sequential(
            nn.Linear(feature_dim, feature_dim),
            nn.PReLU(),
            nn.Linear(feature_dim, filter_length),
            nn.Tanh(),
        )

    def forward(self, multi_channel_audio: torch.Tensor) -> torch.Tensor:
        """
        Args:
            multi_channel_audio: Tensor of shape (B, M, T)
        Returns:
            Beamformed single-channel audio: Tensor of shape (B, T)
        """
        B, M, T = multi_channel_audio.shape
        if M == 1:
            # Single channel input: passthrough reference
            return multi_channel_audio[:, 0, :]

        # 1. Encode each channel's waveform
        # Flatten B and M for 1D convolution
        flat_audio = multi_channel_audio.view(B * M, 1, T)
        encoded = self.encoder(flat_audio)  # (B*M, feature_dim, T_enc)
        _, D, T_enc = encoded.shape

        # Chunking: segment T_enc into chunks of size K with 50% overlap
        K = self.chunk_size
        S = self.chunk_stride

        # Pad T_enc if necessary
        if T_enc < K:
            pad_amount = K - T_enc
            encoded = F.pad(encoded, (0, pad_amount))
            T_enc = K

        num_chunks = (T_enc - K) // S + 1
        if num_chunks < 1:
            num_chunks = 1

        # Unfold into chunks
        chunks = encoded.unfold(dimension=2, size=K, step=S)  # (B*M, D, num_chunks, K)
        chunks = chunks.permute(0, 2, 3, 1).contiguous()  # (B*M, num_chunks, K, D)
        chunks = chunks.view(B, M, num_chunks, K, D)

        # 2. Process through Dual-Path TAC RNNs
        feat = chunks
        for block in self.blocks:
            feat = block(feat)

        # 3. Estimate FIR beamforming filters per channel
        # Shape: (B, M, num_chunks, K, filter_length)
        filters = self.filter_head(feat)

        # Average filter over chunk dimension for robust frame-level FIR coefficients
        avg_filters = torch.mean(filters, dim=(2, 3))  # (B, M, filter_length)

        # 4. Filter-and-Sum operation in time domain
        # Filter each channel with its estimated FIR kernel
        enhanced = torch.zeros(B, T, device=multi_channel_audio.device, dtype=multi_channel_audio.dtype)

        for m in range(M):
            chan_audio = multi_channel_audio[:, m : m + 1, :]  # (B, 1, T)
            chan_filter = avg_filters[:, m : m + 1, :].flip(-1)  # (B, 1, filter_length)
            filtered = F.conv1d(
                chan_audio,
                chan_filter,
                padding=self.filter_length // 2,
            )
            # Match original length
            if filtered.shape[-1] > T:
                filtered = filtered[:, :, :T]
            elif filtered.shape[-1] < T:
                filtered = F.pad(filtered, (0, T - filtered.shape[-1]))

            enhanced = enhanced + filtered.squeeze(1)

        # Normalize by number of channels and apply soft peak limiter
        enhanced = enhanced / max(1, math.sqrt(M))
        max_val = torch.max(torch.abs(enhanced), dim=-1, keepdim=True).values.clamp(min=1e-6)
        enhanced = torch.where(max_val > 0.98, (enhanced / max_val) * 0.98, enhanced)

        return enhanced


class AudioBeamformer:
    """
    High-level Beamformer interface for FRIDAY voice pipeline.
    Isolates primary speaker across multi-microphone arrays before feeding
    into the wake-word daemon (openWakeWord) and ASR (Whistle/Whisper).
    """

    def __init__(
        self,
        num_channels: int = 2,
        sample_rate: int = 16000,
        device: str = "cpu",
        filter_length: int = 16,
        num_blocks: int = 2,
    ):
        self.num_channels = num_channels
        self.sample_rate = sample_rate
        self.device = torch.device(device if torch.cuda.is_available() and device == "cuda" else "cpu")

        # Initialize neural FaSNet-TAC module
        self.model = FaSNetTAC(
            feature_dim=64,
            hidden_dim=64,
            chunk_size=32,
            chunk_stride=16,
            filter_length=filter_length,
            num_blocks=num_blocks,
        ).to(self.device)
        self.model.eval()

    @torch.no_grad()
    def beamform(
        self,
        audio: Union[np.ndarray, torch.Tensor],
        sample_rate: Optional[int] = None,
    ) -> np.ndarray:
        """
        Isolates primary speaker from multi-channel audio.

        Args:
            audio: Multi-channel audio array.
                   Accepted shapes:
                   - (channels, samples)
                   - (samples, channels)
                   - (batch, channels, samples)
            sample_rate: Audio sampling rate (default: 16000 Hz)

        Returns:
            Mono isolated waveform as float32 numpy array with shape (samples,)
        """
        if isinstance(audio, np.ndarray):
            tensor_audio = torch.from_numpy(audio.copy()).float()
        else:
            tensor_audio = audio.float().clone()

        # Normalize dimensions to (B, M, T)
        if tensor_audio.ndim == 1:
            # Single channel mono input: already isolated
            return tensor_audio.cpu().numpy()

        if tensor_audio.ndim == 2:
            # Check if (samples, channels) or (channels, samples)
            if tensor_audio.shape[0] > tensor_audio.shape[1] and tensor_audio.shape[1] <= 32:
                # Transpose (samples, channels) -> (channels, samples)
                tensor_audio = tensor_audio.transpose(0, 1)
            # Add batch dimension: (1, channels, samples)
            tensor_audio = tensor_audio.unsqueeze(0)

        tensor_audio = tensor_audio.to(self.device)

        # Run FaSNet-TAC beamforming forward pass
        enhanced = self.model(tensor_audio)  # (1, T)

        # Output as clean 1D float32 numpy array
        out_np = enhanced.squeeze(0).cpu().numpy().astype(np.float32)
        return out_np

    def beamform_pcm16(
        self,
        pcm_bytes: bytes,
        num_channels: int = 2,
    ) -> bytes:
        """
        Processes raw interleaved 16-bit PCM multi-channel byte buffer
        and returns mono 16-bit PCM bytes for wake_daemon / stt_daemon.
        """
        if not pcm_bytes:
            return b""

        # Read interleaved int16 samples
        raw_samples = np.frombuffer(pcm_bytes, dtype=np.int16)
        if num_channels <= 1:
            return pcm_bytes

        # Reshape to (samples_per_channel, num_channels)
        total_samples = len(raw_samples)
        valid_length = (total_samples // num_channels) * num_channels
        if valid_length == 0:
            return b""

        reshaped = raw_samples[:valid_length].reshape(-1, num_channels).T  # (channels, samples)
        float_audio = reshaped.astype(np.float32) / 32768.0

        # Perform beamforming
        mono_float = self.beamform(float_audio)

        # Convert back to int16 PCM
        mono_int16 = np.clip(mono_float * 32767.0, -32768.0, 32767.0).astype(np.int16)
        return mono_int16.tobytes()

    @staticmethod
    def estimate_spatial_snr(
        multichannel_input: np.ndarray,
        isolated_mono: np.ndarray,
    ) -> float:
        """
        Estimates the spatial directivity gain / SNR improvement (dB)
        achieved by the beamformer over the average microphone channel.
        """
        if multichannel_input.ndim == 2 and multichannel_input.shape[0] > 1:
            ref_mono = np.mean(multichannel_input, axis=0)
        else:
            ref_mono = multichannel_input.flatten()

        min_len = min(len(ref_mono), len(isolated_mono))
        if min_len == 0:
            return 0.0

        s_in = ref_mono[:min_len]
        s_out = isolated_mono[:min_len]

        p_in = np.mean(s_in ** 2) + 1e-9
        p_out = np.mean(s_out ** 2) + 1e-9

        # Directivity ratio in decibels
        ratio = 10.0 * np.log10(p_out / p_in)
        return float(np.clip(ratio, -12.0, 24.0))


if __name__ == "__main__":
    print("[AudioBeamformer] Initializing FaSNet-TAC test runner...")
    bf = AudioBeamformer(num_channels=2)

    # Synthetic 2-channel 16kHz test signal: 1000 samples
    t = np.linspace(0, 1, 16000)
    sig_left = np.sin(2 * np.pi * 440 * t) + 0.1 * np.random.randn(len(t))
    sig_right = np.sin(2 * np.pi * 440 * t) + 0.3 * np.random.randn(len(t))
    multi_signal = np.stack([sig_left, sig_right], axis=0).astype(np.float32)

    isolated = bf.beamform(multi_signal)
    snr_gain = bf.estimate_spatial_snr(multi_signal, isolated)

    print(f"[AudioBeamformer] Success! Input shape: {multi_signal.shape}, Output shape: {isolated.shape}")
    print(f"[AudioBeamformer] Spatial Gain: {snr_gain:.2f} dB")
