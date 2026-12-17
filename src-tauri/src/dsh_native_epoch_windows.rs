//! Windows-only native crash witness. Runtime acceptance remains pending.
//! All evidence originates in
//! native handles retained before runtime admission, never process-name scans.
use super::{Epoch,ProcessIdentity,SystemContext};
use crate::health::{FileTime,GetCurrentProcess,GetProcessTimes};
use std::{ffi::c_void,io::Write,os::windows::{io::{AsRawHandle,FromRawHandle,OwnedHandle,RawHandle},process::CommandExt}};

const WAIT_OBJECT_0:u32=0;const WAIT_TIMEOUT:u32=258;
const QUERY:u32=0x1000;const SYNCHRONIZE:u32=0x0010_0000;
#[link(name="kernel32")]
extern "system" {
    fn OpenProcess(access:u32,inherit:i32,pid:u32)->isize;
    fn GetProcessId(process:RawHandle)->u32;
    fn WaitForSingleObject(handle:RawHandle,milliseconds:u32)->u32;
    fn CreateJobObjectW(attributes:*const c_void,name:*const u16)->RawHandle;
    fn OpenJobObjectW(access:u32,inherit:i32,name:*const u16)->RawHandle;
    fn GetLastError()->u32;
    fn SetInformationJobObject(job:RawHandle,class:u32,information:*const c_void,length:u32)->i32;
    fn AssignProcessToJobObject(job:RawHandle,process:RawHandle)->i32;
    fn IsProcessInJob(process:RawHandle,job:RawHandle,inside:*mut i32)->i32;
    fn GetTickCount64()->u64;
    fn GetSystemDirectoryW(buffer:*mut u16,size:u32)->u32;
}
fn error(label:&str)->String{format!("{label}: {}",std::io::Error::last_os_error())}
fn owned(raw:RawHandle,label:&str)->Result<OwnedHandle,String>{if raw.is_null()||raw as isize == -1{return Err(error(label));}Ok(unsafe{OwnedHandle::from_raw_handle(raw)})}
fn wide(value:&str)->Vec<u16>{value.encode_utf16().chain(std::iter::once(0)).collect()}
fn identity(handle:RawHandle)->Result<ProcessIdentity,String>{let mut created=FileTime::default();let mut exit=FileTime::default();let mut kernel=FileTime::default();let mut user=FileTime::default();if unsafe{GetProcessTimes(handle as isize,&mut created,&mut exit,&mut kernel,&mut user)}==0{return Err(error("Cannot read exact process creation identity"));}let pid=unsafe{GetProcessId(handle)};let created_100ns=created.ticks();if pid==0||created_100ns==0{return Err("Native process identity is absent".into());}Ok(ProcessIdentity{pid,created_100ns})}
pub(super) fn current_identity()->Result<ProcessIdentity,String>{identity(unsafe{GetCurrentProcess()} as RawHandle)}
pub(super) fn uptime_ms()->u64{unsafe{GetTickCount64()}}
/// Optional diagnostic/corroborating context from fixed LOCAL WMI classes.
/// The clock-derived boot timestamp never authorizes recovery by itself.
pub(super) fn system_context()->Result<SystemContext,String>{
    use std::{os::windows::ffi::OsStringExt,time::{Duration,Instant}};
    #[derive(serde::Deserialize)]#[serde(rename_all="camelCase",deny_unknown_fields)]
    struct Wire{machine_uuid:String,windows_directory:String,system_drive:String,install_date:String,last_boot_100ns:String}
    let mut directory=[0_u16;32768];let length=unsafe{GetSystemDirectoryW(directory.as_mut_ptr(),directory.len() as u32)} as usize;
    if length==0||length>=directory.len(){return Err(error("Cannot locate Windows system directory"));}
    let executable=std::path::PathBuf::from(std::ffi::OsString::from_wide(&directory[..length])).join("WindowsPowerShell").join("v1.0").join("powershell.exe");
    const QUERY_SCRIPT:&str=r#"$ErrorActionPreference='Stop';[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false);Import-Module -Name ($PSHOME+'\Modules\CimCmdlets\CimCmdlets.psd1') -ErrorAction Stop;Import-Module -Name ($PSHOME+'\Modules\Microsoft.PowerShell.Utility\Microsoft.PowerShell.Utility.psd1') -ErrorAction Stop;$os=@(CimCmdlets\Get-CimInstance -Namespace root/cimv2 -ClassName Win32_OperatingSystem -OperationTimeoutSec 5);$machine=@(CimCmdlets\Get-CimInstance -Namespace root/cimv2 -ClassName Win32_ComputerSystemProduct -OperationTimeoutSec 5);if($os.Count -ne 1 -or $machine.Count -ne 1){throw 'Local Windows identity is ambiguous'};[ordered]@{machineUuid=[string]$machine[0].UUID;windowsDirectory=[string]$os[0].WindowsDirectory;systemDrive=[string]$os[0].SystemDrive;installDate=$os[0].InstallDate.ToUniversalTime().ToFileTimeUtc().ToString([Globalization.CultureInfo]::InvariantCulture);lastBoot100ns=$os[0].LastBootUpTime.ToUniversalTime().ToFileTimeUtc().ToString([Globalization.CultureInfo]::InvariantCulture)}|Microsoft.PowerShell.Utility\ConvertTo-Json -Compress"#;
    let mut child=std::process::Command::new(executable).args(["-NoLogo","-NoProfile","-NonInteractive","-Command",QUERY_SCRIPT]).env_remove("PSModulePath")
        .stdin(std::process::Stdio::null()).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::null()).creation_flags(0x08000000).spawn().map_err(|e|e.to_string())?;
    let until=Instant::now()+Duration::from_secs(15);
    loop{if child.try_wait().map_err(|e|e.to_string())?.is_some(){break;}if Instant::now()>=until{let _=child.kill();let _=child.wait();return Err("Local Windows witness query timed out".into());}std::thread::sleep(Duration::from_millis(25));}
    let output=child.wait_with_output().map_err(|e|e.to_string())?;
    if !output.status.success()||output.stdout.len()>4096{return Err("Local Windows witness query failed its fixed bound".into());}
    let wire:Wire=serde_json::from_slice(&output.stdout).map_err(|_|"Local Windows witness is malformed")?;
    uuid::Uuid::parse_str(&wire.machine_uuid).map_err(|_|"No local machine UUID is available")?;
    let uuid=wire.machine_uuid.to_ascii_lowercase();let digits=uuid.replace('-',"");
    if digits.chars().all(|c|c=='0')||digits.chars().all(|c|c=='f')||wire.windows_directory.is_empty()||wire.system_drive.is_empty()||wire.install_date.is_empty(){return Err("Local Windows machine/installation identity is unavailable".into());}
    let last_boot_100ns=wire.last_boot_100ns.parse::<u64>().map_err(|_|"Local Windows restart timestamp is invalid")?;
    if last_boot_100ns==0{return Err("Local Windows restart timestamp is absent".into());}
    Ok(SystemContext{machine_uuid:uuid,windows_directory:wire.windows_directory,system_drive:wire.system_drive,install_date:wire.install_date,last_boot_100ns})
}
fn exact_process(expected:&ProcessIdentity,access:u32)->Result<OwnedHandle,String>{let handle=owned(unsafe{OpenProcess(access|QUERY|SYNCHRONIZE,0,expected.pid)} as RawHandle,"Cannot retain exact native process")?;if identity(handle.as_raw_handle())?!=*expected{return Err("The native PID was reused; it is not the captured process".into());}Ok(handle)}

pub(super) fn verify_ready(epoch:&Epoch)->Result<(),String>{
    if epoch.status!="ready" || epoch.parent!=current_identity()?{return Err("The current process does not own this ready native epoch".into());}
    let guardian=exact_process(epoch.guardian.as_ref().ok_or("Native guardian identity is missing")?,0)?;
    if unsafe{WaitForSingleObject(guardian.as_raw_handle(),0)}!=WAIT_TIMEOUT{return Err("The exact native guardian is no longer alive".into());}
    let name=wide(&epoch.job_name);let job=owned(unsafe{OpenJobObjectW(4,0,name.as_ptr())},"Cannot retain exact native containment")?;let mut inside=0;
    if unsafe{IsProcessInJob(GetCurrentProcess() as RawHandle,job.as_raw_handle(),&mut inside)}==0||inside==0{return Err("The current process is outside its native containment".into());}Ok(())
}

#[repr(C)]#[derive(Default)]struct BasicLimits {process_time:i64,job_time:i64,flags:u32,min:usize,max:usize,active:u32,affinity:usize,priority:u32,scheduling:u32}
#[repr(C)]#[derive(Default)]struct IoCounters {read:u64,write:u64,other:u64,read_bytes:u64,write_bytes:u64,other_bytes:u64}
#[repr(C)]#[derive(Default)]struct Limits {basic:BasicLimits,io:IoCounters,process_memory:usize,job_memory:usize,peak_process:usize,peak_job:usize}
pub(super) struct NativeOwner {job:OwnedHandle,parent:OwnedHandle}
impl NativeOwner {
    pub(super) fn capture(epoch:&Epoch)->Result<Self,String>{
        // SET_QUOTA | TERMINATE are required by AssignProcessToJobObject.
        let parent=exact_process(&epoch.parent,0x0100|0x0001)?;
        if unsafe{WaitForSingleObject(parent.as_raw_handle(),0)}!=WAIT_TIMEOUT{return Err("Native parent exited before containment".into());}
        let name=wide(&epoch.job_name);let raw=unsafe{CreateJobObjectW(std::ptr::null(),name.as_ptr())};let existed=unsafe{GetLastError()}==183;
        let job=owned(raw,"Cannot create native crash containment")?;if existed{return Err("Native containment name was already occupied".into());}
        let mut limits=Limits::default();limits.basic.flags=0x2000; // KILL_ON_JOB_CLOSE; no breakaway flags.
        if unsafe{SetInformationJobObject(job.as_raw_handle(),9,&limits as *const _ as *const c_void,std::mem::size_of::<Limits>() as u32)}==0{return Err(error("Cannot configure native crash containment"));}
        if unsafe{AssignProcessToJobObject(job.as_raw_handle(),parent.as_raw_handle())}==0{return Err(error("Cannot bind native application containment"));}
        Ok(Self{job,parent})
    }
    pub(super) fn wait_parent(&self)->Result<(),String>{
        loop{match unsafe{WaitForSingleObject(self.parent.as_raw_handle(),250)}{WAIT_OBJECT_0=>return Ok(()),WAIT_TIMEOUT=>{},_=>return Err(error("Cannot wait for exact native parent"))}}
    }
    pub(super) fn terminate_and_join(&self)->Result<(),String>{
        // Documented JOB_OBJECT_TERMINATE_AT_END_OF_JOB establishes an atomic
        // terminal job state, rejects new assignments and signals this same
        // kernel object after ALL job processes terminate. This handles a late
        // descendant born before the cutoff without historical PID enumeration.
        let action=0_u32;
        if unsafe{SetInformationJobObject(self.job.as_raw_handle(),6,&action as *const _ as *const c_void,std::mem::size_of_val(&action) as u32)}==0{return Err(error("Cannot establish terminal native job action"));}
        let mut limits=Limits::default();limits.basic.flags=0x2000|0x0004;limits.basic.job_time=10_000;
        if unsafe{SetInformationJobObject(self.job.as_raw_handle(),9,&limits as *const _ as *const c_void,std::mem::size_of::<Limits>() as u32)}==0{return Err(error("Cannot establish terminal native job limit"));}
        if unsafe{WaitForSingleObject(self.job.as_raw_handle(),0)}==WAIT_OBJECT_0{return Ok(());}
        let executable=std::env::current_exe().map_err(|e|e.to_string())?;
        #[cfg(not(test))]
        let mut command={let mut command=std::process::Command::new(executable);command.arg("--dsh-native-epoch-pulse");command};
        #[cfg(test)]
        let mut command=super::acceptance::pulse_command(&executable);
        let mut pulse=command
            .stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).creation_flags(0x08000000)
            .spawn().map_err(|e|format!("Cannot create harmless native join witness: {e}"))?;
        if unsafe{AssignProcessToJobObject(self.job.as_raw_handle(),pulse.as_raw_handle())}==0{
            drop(pulse.stdin.take());let _=pulse.wait();
            return if unsafe{WaitForSingleObject(self.job.as_raw_handle(),0)}==WAIT_OBJECT_0{Ok(())}else{Err(error("Cannot contain native join witness"))};
        }
        let mut gate=pulse.stdin.take().ok_or("Native join witness gate is absent")?;gate.write_all(b"j").map_err(|e|e.to_string())?;drop(gate);
        loop{match unsafe{WaitForSingleObject(self.job.as_raw_handle(),250)}{WAIT_OBJECT_0=>{let _=pulse.wait();return Ok(());},WAIT_TIMEOUT=>{},_=>return Err(error("Cannot join the exact terminal native job"))}}
    }
}
