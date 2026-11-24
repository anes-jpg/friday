//! The bootstrap consumes only its bounded launch frame, leaving MCP stdin intact.
//! The parent assigns this waiting process to a Windows Job before writing it.
use std::io::{Read, Write};

pub fn encode(program: &str, args: &[String]) -> Result<Vec<u8>, String> {
    if program.is_empty()
        || program.len() > 2000
        || args.len() > 64
        || args
            .iter()
            .any(|arg| arg.len() > 4000 || arg.contains('\0'))
        || program.contains(['\r', '\n', '\0'])
    {
        return Err("Invalid MCP executable launch frame".into());
    }
    let mut bytes = Vec::new();
    bytes.extend_from_slice(&(args.len() as u32 + 1).to_le_bytes());
    for value in std::iter::once(program).chain(args.iter().map(String::as_str)) {
        bytes.extend_from_slice(&(value.len() as u32).to_le_bytes());
        bytes.extend_from_slice(value.as_bytes());
    }
    Ok(bytes)
}

fn number(input: &mut impl Read) -> Result<u32, String> {
    let mut bytes = [0; 4];
    input
        .read_exact(&mut bytes)
        .map_err(|_| "MCP launch gate closed before ownership was established")?;
    Ok(u32::from_le_bytes(bytes))
}

pub fn decode(input: &mut impl Read) -> Result<(String, Vec<String>), String> {
    let count = number(input)?;
    if count == 0 || count > 65 {
        return Err("Invalid MCP launch argument count".into());
    }
    let mut values = Vec::new();
    for index in 0..count {
        let size = number(input)? as usize;
        if size > if index == 0 { 2000 } else { 4000 } {
            return Err("MCP launch field exceeds its bound".into());
        }
        let mut bytes = vec![0; size];
        input
            .read_exact(&mut bytes)
            .map_err(|_| "MCP launch frame was interrupted")?;
        values.push(String::from_utf8(bytes).map_err(|_| "MCP launch frame must be UTF-8")?);
    }
    let program = values.remove(0);
    encode(&program, &values)?;
    Ok((program, values))
}

// The same source is compiled by the executable entrypoint and the host codec.
#[allow(dead_code)]
pub fn run() -> Result<i32, String> {
    let (program, args) = {
        // Read the OS handle directly. Rust's global Stdin is buffered and could
        // read ahead into the first MCP request before the server inherits it.
        #[cfg(windows)]
        {
            use std::os::windows::io::{AsRawHandle, FromRawHandle};
            let mut input = std::mem::ManuallyDrop::new(unsafe {
                std::fs::File::from_raw_handle(std::io::stdin().as_raw_handle())
            });
            decode(&mut *input)?
        }
        #[cfg(not(windows))]
        {
            decode(&mut std::io::stdin())?
        }
    };
    let mut command = std::process::Command::new(program);
    command
        .args(args)
        .stdin(std::process::Stdio::inherit())
        .stdout(std::process::Stdio::inherit())
        .stderr(std::process::Stdio::inherit());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let mut child = command
        .spawn()
        .map_err(|_| "Configured MCP executable could not start")?;
    let status = child
        .wait()
        .map_err(|_| "Configured MCP executable could not be awaited")?;
    let _ = std::io::stdout().flush();
    Ok(status.code().unwrap_or(1))
}
