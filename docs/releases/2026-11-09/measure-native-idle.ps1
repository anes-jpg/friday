param(
    [Parameter(Mandatory = $true)]
    [ValidateRange(1, 2147483647)]
    [int]$RootProcessId,
    [ValidateRange(5, 30)]
    [int]$Seconds = 15
)

$ErrorActionPreference = 'Stop'
$rootProcess = Get-Process -Id $RootProcessId
if ($rootProcess.ProcessName -ne 'friday') {
    throw 'Pass the PID of the installed FRIDAY process. This probe does not launch the app.'
}
$rootStartTicks = $rootProcess.StartTime.Ticks

function Read-OwnedCpu {
    $rows = @(Get-CimInstance Win32_Process -OperationTimeoutSec 2 | Select-Object ProcessId, ParentProcessId)
    $owned = [System.Collections.Generic.HashSet[int]]::new()
    $null = $owned.Add($RootProcessId)
    do {
        $added = $false
        foreach ($row in $rows) {
            if ($owned.Contains([int]$row.ParentProcessId) -and $owned.Add([int]$row.ProcessId)) {
                $added = $true
            }
        }
    } while ($added)
    foreach ($ownedId in $owned) {
        $process = Get-Process -Id $ownedId -ErrorAction SilentlyContinue
        if ($null -ne $process) {
            [pscustomobject]@{
                Id = $ownedId
                Name = $process.ProcessName
                Started = $process.StartTime.Ticks
                CpuSeconds = $process.TotalProcessorTime.TotalSeconds
            }
        }
    }
}

$previous = @{}
$observed = @{}
foreach ($row in @(Read-OwnedCpu)) {
    $previous[$row.Id] = $row
    $observed[$row.Id] = $row.Name
}
$totalCpuSeconds = 0.0
$topologyChanged = $false
$samples = 0
$timer = [System.Diagnostics.Stopwatch]::StartNew()
while ($timer.Elapsed.TotalSeconds -lt $Seconds) {
    Start-Sleep -Milliseconds 1000
    $rootProcess = Get-Process -Id $RootProcessId -ErrorAction Stop
    if ($rootProcess.StartTime.Ticks -ne $rootStartTicks) { throw 'The original FRIDAY process exited.' }
    $current = @{}
    foreach ($row in @(Read-OwnedCpu)) {
        $current[$row.Id] = $row
        $observed[$row.Id] = $row.Name
        if ($previous.ContainsKey($row.Id) -and $previous[$row.Id].Started -eq $row.Started) {
            $totalCpuSeconds += [Math]::Max(0, $row.CpuSeconds - $previous[$row.Id].CpuSeconds)
        } else {
            $topologyChanged = $true
            $totalCpuSeconds += $row.CpuSeconds
        }
    }
    if ($current.Count -ne $previous.Count) { $topologyChanged = $true }
    $previous = $current
    $samples += 1
}
$timer.Stop()
$elapsed = $timer.Elapsed.TotalSeconds
$logicalProcessors = [Environment]::ProcessorCount
[pscustomobject]@{
    TimestampUtc = [DateTime]::UtcNow.ToString('o')
    RootProcessId = $RootProcessId
    ElapsedSeconds = [Math]::Round($elapsed, 3)
    Samples = $samples
    LogicalProcessors = $logicalProcessors
    CpuSeconds = [Math]::Round($totalCpuSeconds, 4)
    OneCorePercent = [Math]::Round(100 * $totalCpuSeconds / $elapsed, 3)
    SystemCapacityPercent = [Math]::Round(100 * $totalCpuSeconds / $elapsed / $logicalProcessors, 3)
    ObservedProcessCount = $observed.Count
    ProcessNames = @($observed.Values | Sort-Object -Unique)
    ProcessTopologyChanged = $topologyChanged
    Scope = 'FRIDAY and sampled descendants; excludes short-lived processes that exit between samples. This does not isolate Orb rendering cost.'
} | ConvertTo-Json -Depth 3
