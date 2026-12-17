//! UNINTEGRATED / UNEXECUTED v2 candidate.
//! Native crash witness. The guardian joins OS process trees; no HTTP/IPC caller
//! can submit a pid, joined boolean, boot identity or a replacement proof.
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::{path::Path, sync::OnceLock, time::Duration};

#[cfg(windows)]
#[path = "dsh_native_epoch_windows.rs"]
mod platform;
#[path = "dsh_native_epoch_restart.rs"]
mod restart;

static CURRENT: OnceLock<Epoch> = OnceLock::new();

#[cfg(all(test, windows))]
#[path = "dsh_native_epoch_acceptance.rs"]
pub(crate) mod acceptance;

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct ProcessIdentity { pub(crate) pid: u32, pub(crate) created_100ns: u64 }

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Epoch {
    id: String, parent: ProcessIdentity, guardian: Option<ProcessIdentity>,
    job_name: String, status: String, created_at: i64, joined_at: Option<i64>,
    proof_id: Option<String>, native_barrier: Option<String>,
    #[serde(default)] system: Option<SystemContext>,
}
#[derive(Clone,Debug,Eq,PartialEq,Serialize,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
struct SystemContext{machine_uuid:String,windows_directory:String,system_drive:String,install_date:String,last_boot_100ns:u64}
impl SystemContext{fn same_system(&self,other:&Self)->bool{self.machine_uuid==other.machine_uuid&&self.windows_directory.eq_ignore_ascii_case(&other.windows_directory)&&self.system_drive.eq_ignore_ascii_case(&other.system_drive)&&self.install_date==other.install_date}}

/// Opaque, native-created evidence. It is intentionally not Deserialize or an
/// inbound DTO. Only an exact runtime->epoch mapping can produce this value.
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DeadGeneration {
    pub(crate) runtime_id: String, pub(crate) generation: String,
    pub(crate) epoch_id: String, pub(crate) proof_id: String, pub(crate) basis: String,
}

fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
        .map(|value| value.as_millis().min(i64::MAX as u128) as i64).unwrap_or(0)
}
fn encode<T: Serialize>(value: &T) -> Result<String, String> { serde_json::to_string(value).map_err(|e|e.to_string()) }
fn schema(conn: &Connection) -> Result<(), String> {
    conn.execute_batch("CREATE TABLE IF NOT EXISTS dsh_native_epochs(id TEXT PRIMARY KEY,status TEXT NOT NULL,record TEXT NOT NULL CHECK(json_valid(record)));
        CREATE TABLE IF NOT EXISTS dsh_native_epoch_runtimes(runtime_id TEXT NOT NULL,generation TEXT NOT NULL,epoch_id TEXT NOT NULL REFERENCES dsh_native_epochs(id),PRIMARY KEY(runtime_id,generation));
        CREATE TABLE IF NOT EXISTS dsh_native_generation_proofs(runtime_id TEXT NOT NULL,generation TEXT NOT NULL,epoch_id TEXT NOT NULL,proof_id TEXT NOT NULL,basis TEXT NOT NULL,PRIMARY KEY(runtime_id,generation));")
        .map_err(|e|e.to_string())
        .and_then(|_|restart::schema(conn))
}
fn load(conn: &Connection, id: &str) -> Result<Epoch, String> {
    let (status, raw): (String,String) = conn.query_row("SELECT status,record FROM dsh_native_epochs WHERE id=?1",params![id],|r|Ok((r.get(0)?,r.get(1)?))).map_err(|e|e.to_string())?;
    let epoch: Epoch = serde_json::from_str(&raw).map_err(|_|"Native process evidence is unreadable")?;
    if epoch.id!=id || epoch.status!=status || epoch.parent.pid==0 || epoch.parent.created_100ns==0
        || epoch.job_name!=format!("Local\\FRIDAY-native-epoch-{id}")
        || !matches!(epoch.status.as_str(),"prepared"|"ready"|"reaping"|"joined")
        || (epoch.status!="prepared" && epoch.guardian.as_ref().is_none_or(|guardian|guardian.pid==0||guardian.created_100ns==0))
        || (epoch.status=="joined") != (epoch.proof_id.is_some() && epoch.joined_at.is_some() && epoch.native_barrier.as_deref()==Some("job_time_limit_signaled")) {
        return Err("Native process evidence disagrees with its indexed identity".into());
    }
    Ok(epoch)
}
fn save(conn: &Connection, value: &Epoch) -> Result<(), String> {
    let changed=conn.execute("UPDATE dsh_native_epochs SET status=?1,record=?2 WHERE id=?3",params![value.status,encode(value)?,value.id]).map_err(|e|e.to_string())?;
    if changed!=1 {return Err("The exact native epoch disappeared".into());} Ok(())
}

/// Run once, after database open and before AgentCore, schedulers, SDKs, WebView
/// children or any tool producer is initialized. The guardian starts outside
/// the new job, then assigns this process. All later child creation inherits
/// containment atomically in the kernel, including spawn-before-PID crashes.
#[cfg(windows)]
pub(crate) fn establish(conn: &Connection, database_path: &Path) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    schema(conn)?;
    if CURRENT.get().is_some() {return Err("Native epoch was already established".into());}
    let id=uuid::Uuid::now_v7().to_string();
    let epoch=Epoch{id:id.clone(),parent:platform::current_identity()?,guardian:None,
        job_name:format!("Local\\FRIDAY-native-epoch-{id}"),status:"prepared".into(),created_at:now(),joined_at:None,proof_id:None,native_barrier:None,system:platform::system_context().ok()};
    conn.execute("INSERT INTO dsh_native_epochs(id,status,record) VALUES(?1,'prepared',?2)",params![id,encode(&epoch)?]).map_err(|e|e.to_string())?;
    let executable=std::env::current_exe().map_err(|e|e.to_string())?;
    let database_path=database_path.canonicalize().map_err(|e|format!("Native epoch requires the exact existing database: {e}"))?;
    #[cfg(not(test))]
    let mut command={let mut command=std::process::Command::new(executable);command.arg("--dsh-native-epoch-guardian")
        .arg(&database_path).arg(&id).arg(epoch.parent.pid.to_string()).arg(epoch.parent.created_100ns.to_string());command};
    #[cfg(test)]
    let mut command=acceptance::guardian_command(&executable,&database_path,&id,&epoch.parent);
    let mut guardian=command
        .stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null())
        .creation_flags(0x08000000).spawn().map_err(|e|format!("Cannot start native crash guardian: {e}"))?;
    let until=std::time::Instant::now()+Duration::from_secs(10);
    loop {
        let observed=load(conn,&id)?;
        if observed.status=="ready" {
            platform::verify_ready(&observed)?;
            CURRENT.set(observed).map_err(|_|"Native epoch was initialized twice")?;
            return Ok(());
        }
        if guardian.try_wait().map_err(|e|e.to_string())?.is_some() || std::time::Instant::now()>=until {
            return Err("Native crash containment did not become authoritative; no tool or runtime was admitted".into());
        }
        std::thread::sleep(Duration::from_millis(25));
    }
}
#[cfg(not(windows))]
pub(crate) fn establish(_conn:&Connection,_path:&Path)->Result<(),String>{Err("Native goal crash recovery requires Windows containment".into())}

pub(crate) fn bind_runtime(conn:&Connection,runtime:&str,generation:&str)->Result<(),String>{
    let epoch=CURRENT.get().ok_or("No authoritative native crash epoch exists")?;
    #[cfg(windows)] platform::verify_ready(epoch)?;
    let existing:Option<String>=conn.query_row("SELECT epoch_id FROM dsh_native_epoch_runtimes WHERE runtime_id=?1 AND generation=?2",params![runtime,generation],|r|r.get(0)).optional().map_err(|e|e.to_string())?;
    if existing.as_deref().is_some_and(|id|id!=epoch.id){return Err("A runtime generation cannot change its native process epoch".into());}
    conn.execute("INSERT INTO dsh_native_epoch_runtimes(runtime_id,generation,epoch_id) VALUES(?1,?2,?3) ON CONFLICT DO NOTHING",params![runtime,generation,epoch.id]).map_err(|e|e.to_string())?;
    Ok(())
}
pub(crate) fn require_current(conn:&Connection,runtime:&str,generation:&str)->Result<(),String>{
    #[cfg(test)] if test_runtime(conn,runtime,generation)? {return Ok(());}
    let current=CURRENT.get().ok_or("No authoritative native crash epoch exists")?;
    let epoch:String=conn.query_row("SELECT epoch_id FROM dsh_native_epoch_runtimes WHERE runtime_id=?1 AND generation=?2",params![runtime,generation],|r|r.get(0)).map_err(|_|"The runtime has no exact native crash binding")?;
    if epoch!=current.id{return Err("A previous native process epoch cannot execute".into());}
    #[cfg(windows)] platform::verify_ready(current)?;
    Ok(())
}

/// Guardian/native join or a locally observed kernel-tick rollback after a
/// prior persisted checkpoint is required. Restart assertions, wall clocks,
/// missing PIDs and LastBootUpTime alone never release ownership.
pub(crate) fn dead_generation(conn:&Connection,runtime:&str,generation:&str)->Result<DeadGeneration,String>{
    let id:String=conn.query_row("SELECT epoch_id FROM dsh_native_epoch_runtimes WHERE runtime_id=?1 AND generation=?2",params![runtime,generation],|r|r.get(0)).map_err(|_|"This legacy runtime has no native crash witness; no recovery proof was invented")?;
    let epoch=load(conn,&id)?;
    let canonical:Option<(String,String,String)>=conn.query_row("SELECT epoch_id,proof_id,basis FROM dsh_native_generation_proofs WHERE runtime_id=?1 AND generation=?2",params![runtime,generation],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).optional().map_err(|e|e.to_string())?;
    if let Some((epoch_id,proof_id,basis))=canonical{
        if epoch_id!=id||!proof_exists(conn,&epoch,runtime,generation,&proof_id,&basis)?{return Err("The canonical native generation proof lost its exact source".into());}
        return Ok(DeadGeneration{runtime_id:runtime.into(),generation:generation.into(),epoch_id,proof_id,basis});
    }
    if epoch.status=="joined" {
        return canonical_proof(conn,runtime,generation,&id,epoch.proof_id.clone().ok_or("Native join has no proof identity")?,"guardian_process_tree_join");
    }
    let has_runtime_proofs:bool=conn.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='harness_runtime_join_proofs')",[],|r|r.get(0)).map_err(|e|e.to_string())?;
    if has_runtime_proofs {
        let native:Option<String>=conn.query_row("SELECT proof_id FROM harness_runtime_join_proofs WHERE runtime_id=?1 AND host_generation=?2 ORDER BY rowid DESC LIMIT 1",params![runtime,generation],|r|r.get(0)).optional().map_err(|e|e.to_string())?;
        if let Some(proof_id)=native {return canonical_proof(conn,runtime,generation,&id,proof_id,"native_runtime_join");}
    }
    if CURRENT.get().is_some_and(|current|current.id==id){return Err("The current application epoch cannot be declared dead without an exact completed runtime join".into());}
    let proof_id=restart::prove_or_checkpoint(conn,&epoch)?;
    canonical_proof(conn,runtime,generation,&id,proof_id,"native_restart_witness")
}
fn canonical_proof(conn:&Connection,runtime:&str,generation:&str,id:&str,proof_id:String,basis:&str)->Result<DeadGeneration,String>{
    conn.execute("INSERT INTO dsh_native_generation_proofs(runtime_id,generation,epoch_id,proof_id,basis)VALUES(?1,?2,?3,?4,?5)",params![runtime,generation,id,proof_id,basis]).map_err(|e|e.to_string())?;
    Ok(DeadGeneration{runtime_id:runtime.into(),generation:generation.into(),epoch_id:id.into(),proof_id,basis:basis.into()})
}
fn proof_exists(conn:&Connection,epoch:&Epoch,runtime:&str,generation:&str,id:&str,basis:&str)->Result<bool,String>{match basis{
    "guardian_process_tree_join"=>Ok(epoch.status=="joined"&&epoch.proof_id.as_deref()==Some(id)),
    "native_restart_witness"=>restart::proof_exists(conn,epoch,id),
    "native_runtime_join"=>conn.query_row("SELECT EXISTS(SELECT 1 FROM harness_runtime_join_proofs p JOIN dsh_native_epoch_runtimes r ON r.runtime_id=p.runtime_id AND r.generation=p.host_generation WHERE r.epoch_id=?1 AND p.proof_id=?2 AND p.runtime_id=?3 AND p.host_generation=?4)",params![epoch.id,id,runtime,generation],|r|r.get(0)).map_err(|e|e.to_string()),
    _=>Ok(false),
}}

#[cfg(test)]
pub(crate) fn register_test_runtime(conn:&Connection,runtime:&str,generation:&str)->Result<(),String>{
    conn.execute_batch("CREATE TEMP TABLE IF NOT EXISTS dsh_native_epoch_test_authority(runtime_id TEXT NOT NULL,generation TEXT NOT NULL,PRIMARY KEY(runtime_id,generation));").map_err(|e|e.to_string())?;
    conn.execute("INSERT OR IGNORE INTO dsh_native_epoch_test_authority VALUES(?1,?2)",params![runtime,generation]).map_err(|e|e.to_string())?;Ok(())
}
/// Explicit fixture seed only. It is absent from ordinary binaries and never
/// accepts a transport DTO or relaxes the production native witness parser.
#[cfg(test)]
pub(crate) fn register_test_joined_runtime(conn:&Connection,runtime:&str,generation:&str)->Result<(),String>{
    schema(conn)?;let id=uuid::Uuid::now_v7().to_string();
    let epoch=Epoch{id:id.clone(),parent:ProcessIdentity{pid:4,created_100ns:7},guardian:Some(ProcessIdentity{pid:5,created_100ns:8}),job_name:format!("Local\\FRIDAY-native-epoch-{id}"),status:"joined".into(),created_at:1,joined_at:Some(2),proof_id:Some(uuid::Uuid::now_v7().to_string()),native_barrier:Some("job_time_limit_signaled".into()),system:None};
    conn.execute("INSERT INTO dsh_native_epochs(id,status,record)VALUES(?1,'joined',?2)",params![id,encode(&epoch)?]).map_err(|e|e.to_string())?;
    conn.execute("INSERT INTO dsh_native_epoch_runtimes(runtime_id,generation,epoch_id)VALUES(?1,?2,?3)",params![runtime,generation,id]).map_err(|e|e.to_string())?;Ok(())
}
#[cfg(test)]fn test_runtime(conn:&Connection,runtime:&str,generation:&str)->Result<bool,String>{
    let exists:bool=conn.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_temp_master WHERE type='table' AND name='dsh_native_epoch_test_authority')",[],|r|r.get(0)).map_err(|e|e.to_string())?;
    if !exists{return Ok(false);}conn.query_row("SELECT EXISTS(SELECT 1 FROM dsh_native_epoch_test_authority WHERE runtime_id=?1 AND generation=?2)",params![runtime,generation],|r|r.get(0)).map_err(|e|e.to_string())
}

/// Binary-only entry point, dispatched before ordinary application startup.
/// Arguments identify an already-prepared native journal row; they grant no
/// model/service/desktop authority and cannot write a caller-provided proof.
pub fn guardian_main()->Result<(),String>{
    #[cfg(windows)] {guardian_args(&std::env::args_os().skip(2).collect::<Vec<_>>())}
    #[cfg(not(windows))] {Err("Native crash guardian requires Windows".into())}
}

// The application and the test dispatcher invoke the same native guardian core.
#[cfg(windows)]
fn guardian_args(args:&[std::ffi::OsString])->Result<(),String>{
    if args.len()!=4{return Err("Invalid native guardian invocation".into());}
    let id=args[1].to_str().ok_or("Invalid epoch identity")?;
    uuid::Uuid::parse_str(id).map_err(|_|"Invalid epoch identity")?;
    let pid=args[2].to_str().ok_or("Invalid parent identity")?.parse::<u32>().map_err(|_|"Invalid parent identity")?;
    let created_100ns=args[3].to_str().ok_or("Invalid parent creation identity")?.parse::<u64>().map_err(|_|"Invalid parent creation identity")?;
    let conn=Connection::open(Path::new(&args[0])).map_err(|e|e.to_string())?;
    conn.busy_timeout(Duration::from_secs(5)).map_err(|e|e.to_string())?;
    let mut epoch=load(&conn,id)?;
    if epoch.status!="prepared" || epoch.parent!=(ProcessIdentity{pid,created_100ns}) {
        return Err("Native guardian does not match its exact prepared parent epoch".into());
    }
    let owner=platform::NativeOwner::capture(&epoch)?;
    epoch.guardian=Some(platform::current_identity()?);epoch.status="ready".into();save(&conn,&epoch)?;
    owner.wait_parent()?;
    epoch.status="reaping".into();let _=save(&conn,&epoch);
    owner.terminate_and_join()?;
    epoch.status="joined".into();epoch.joined_at=Some(now());epoch.proof_id=Some(uuid::Uuid::now_v7().to_string());epoch.native_barrier=Some("job_time_limit_signaled".into());
    // Retain the authoritative job and process handles until the actual
    // proof is durable. Storage failure cannot be turned into success.
    loop {match save(&conn,&epoch){Ok(())=>return Ok(()),Err(_)=>std::thread::sleep(Duration::from_millis(250))}}
}

/// Harmless native CPU witness. It performs no work until its guardian has
/// assigned it to the exact job and written the one-byte gate. The job time
/// limit, not a process-name scan or an accounting-zero guess, ends this loop.
pub fn pulse_main()->Result<(),String>{
    use std::io::Read;let mut gate=[0_u8;1];std::io::stdin().read_exact(&mut gate).map_err(|_|"Native join pulse was not admitted")?;
    if gate!=[b'j']{return Err("Invalid native join pulse gate".into());}
    loop{std::hint::spin_loop();}
}

#[cfg(test)]
mod tests {
    use super::*;
    fn epoch(conn:&Connection,status:&str)->String {
        schema(conn).unwrap();let id=uuid::Uuid::now_v7().to_string();
        let e=Epoch{id:id.clone(),parent:ProcessIdentity{pid:4,created_100ns:7},guardian:if status=="prepared"{None}else{Some(ProcessIdentity{pid:5,created_100ns:8})},job_name:format!("Local\\FRIDAY-native-epoch-{id}"),status:status.into(),created_at:1,joined_at:None,proof_id:None,native_barrier:None,system:None};
        conn.execute("INSERT INTO dsh_native_epochs(id,status,record)VALUES(?1,?2,?3)",params![id,status,encode(&e).unwrap()]).unwrap();id
    }
    #[test]fn uninstrumented_generation_has_no_fabricated_proof(){let conn=Connection::open_in_memory().unwrap();schema(&conn).unwrap();assert!(dead_generation(&conn,"old","g").unwrap_err().contains("legacy"));}
    #[test]fn status_only_join_is_not_native_evidence(){let conn=Connection::open_in_memory().unwrap();let id=epoch(&conn,"joined");assert!(load(&conn,&id).is_err());}
    #[test]fn exact_persisted_join_covers_unrecorded_child_spawn(){let conn=Connection::open_in_memory().unwrap();let id=epoch(&conn,"reaping");let mut e=load(&conn,&id).unwrap();e.status="joined".into();e.proof_id=Some("native-proof".into());e.joined_at=Some(3);e.native_barrier=Some("job_time_limit_signaled".into());save(&conn,&e).unwrap();conn.execute("INSERT INTO dsh_native_epoch_runtimes VALUES('r','g',?1)",params![id]).unwrap();assert_eq!(dead_generation(&conn,"r","g").unwrap().proof_id,"native-proof");assert!(dead_generation(&conn,"r","other-generation").is_err());}
    #[test]fn canonical_runtime_join_cannot_borrow_another_runtime_in_the_same_epoch(){
        let conn=Connection::open_in_memory().unwrap();let id=epoch(&conn,"reaping");
        conn.execute_batch("CREATE TABLE harness_runtime_join_proofs(proof_id TEXT,runtime_id TEXT,host_generation TEXT);").unwrap();
        conn.execute("INSERT INTO dsh_native_epoch_runtimes VALUES('target','g',?1),('other','g',?1)",params![id]).unwrap();
        conn.execute("INSERT INTO harness_runtime_join_proofs VALUES('other-proof','other','g')",[]).unwrap();
        conn.execute("INSERT INTO dsh_native_generation_proofs VALUES('target','g',?1,'other-proof','native_runtime_join')",params![id]).unwrap();
        assert!(dead_generation(&conn,"target","g").unwrap_err().contains("exact source"));
    }
}
