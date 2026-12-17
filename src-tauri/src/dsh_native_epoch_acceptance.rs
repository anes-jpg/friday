//! SOURCE-ONLY / UNCOMPILED / UNRUN proposal, 2026-12-03.
//! This module exists only in Windows test builds. It adapts libtest dispatch,
//! never the native owner checks, job, crash proof or runtime authority.
use super::ProcessIdentity;
use rusqlite::{Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use std::{ffi::OsString, fs::{self, OpenOptions}, io::{Read, Write}, path::{Path, PathBuf}, process::Command, time::{Duration, Instant}};

const ROLE: &str = "FRIDAY_DSH_NATIVE_ACCEPTANCE_ROLE";
const DIRECTORY: &str = "FRIDAY_DSH_NATIVE_ACCEPTANCE_DIRECTORY";
const CASE: &str = "FRIDAY_DSH_NATIVE_ACCEPTANCE_CASE";
const DATABASE: &str = "FRIDAY_DSH_NATIVE_ACCEPTANCE_DATABASE";
const EPOCH: &str = "FRIDAY_DSH_NATIVE_ACCEPTANCE_EPOCH";
const PARENT_PID: &str = "FRIDAY_DSH_NATIVE_ACCEPTANCE_PARENT_PID";
const PARENT_CREATED: &str = "FRIDAY_DSH_NATIVE_ACCEPTANCE_PARENT_CREATED";

fn command(executable:&Path,test:&str,role:&str)->Command {
    let mut command=Command::new(executable);
    command.args(["--exact",test,"--ignored","--nocapture","--test-threads","1"]).env(ROLE,role);
    command
}
pub(super) fn guardian_command(executable:&Path,database:&Path,epoch:&str,parent:&ProcessIdentity)->Command {
    let mut command=command(executable,"dsh_native_epoch::acceptance::dispatch_guardian","guardian");
    command.env(DATABASE,database).env(EPOCH,epoch).env(PARENT_PID,parent.pid.to_string()).env(PARENT_CREATED,parent.created_100ns.to_string());
    command
}
pub(super) fn pulse_command(executable:&Path)->Command {
    command(executable,"dsh_native_epoch::acceptance::dispatch_pulse","pulse")
}
fn os_env(name:&str)->Result<OsString,String>{std::env::var_os(name).ok_or_else(||format!("Missing acceptance-only {name}"))}
fn output_directory()->Result<PathBuf,String>{
    let path=PathBuf::from(os_env(DIRECTORY)?);
    if !path.is_absolute()||!path.is_dir(){return Err("Acceptance evidence needs an existing absolute directory".into());}
    path.canonicalize().map_err(|e|e.to_string())
}
fn case_name()->Result<String,String>{
    let case=std::env::var(CASE).map_err(|_|"Missing exact acceptance test name")?;
    if case.is_empty()||case.len()>240||!case.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'_'||b==b':'){
        return Err("Invalid exact acceptance test name".into());
    }
    Ok(case)
}
fn publish<T:Serialize>(directory:&Path,name:&str,value:&T)->Result<(),String>{
    let final_path=directory.join(name);let temporary=directory.join(format!("{name}.partial"));
    if final_path.exists(){return Err(format!("Acceptance evidence already exists: {name}"));}
    let mut file=OpenOptions::new().write(true).create_new(true).open(&temporary).map_err(|e|e.to_string())?;
    file.write_all(&serde_json::to_vec_pretty(value).map_err(|e|e.to_string())?).and_then(|_|file.sync_all()).map_err(|e|e.to_string())?;
    drop(file);fs::rename(&temporary,&final_path).map_err(|e|e.to_string())
}
fn read_evidence<T:for<'de>Deserialize<'de>>(directory:&Path,name:&str)->Result<T,String>{
    let mut data=Vec::new();fs::File::open(directory.join(name)).map_err(|e|e.to_string())?.take(16_385).read_to_end(&mut data).map_err(|e|e.to_string())?;
    if data.len()>16_384{return Err("Acceptance evidence exceeded its fixed bound".into());}
    serde_json::from_slice(&data).map_err(|e|e.to_string())
}
#[derive(Clone,Debug,Eq,PartialEq,Serialize,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
struct Prepared { version:u8,case_name:String,fixture_root:PathBuf,database_path:PathBuf }
#[derive(Clone,Debug,Serialize,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
struct Ready { fixture:Prepared,epoch_id:String,parent:ProcessIdentity,guardian:ProcessIdentity }
pub(crate) struct FixtureEpoch { directory:PathBuf,prepared:Prepared }
pub(crate) fn prepare_fixture(root:&Path,database:&Path)->Result<FixtureEpoch,String>{
    let directory=output_directory()?;let case=case_name()?;
    let args=std::env::args().collect::<Vec<_>>();
    if !args.windows(2).any(|pair|pair[0]=="--exact"&&pair[1]==case){
        return Err("Run one exact acceptance case in a fresh process with the serial proposal runner".into());
    }
    let fixture_root=root.canonicalize().map_err(|e|e.to_string())?;
    let database_path=database.canonicalize().map_err(|e|e.to_string())?;
    let temp=std::env::temp_dir().canonicalize().map_err(|e|e.to_string())?;
    if fixture_root.parent()!=Some(temp.as_path())||database_path.parent()!=Some(fixture_root.as_path())
        ||!fixture_root.file_name().and_then(|s|s.to_str()).is_some_and(|s|s.starts_with("friday-dsh-live-")){
        return Err("Acceptance epoch requires this fixture's exact owned temporary database".into());
    }
    let prepared=Prepared{version:1,case_name:case,fixture_root,database_path};
    publish(&directory,"prepared.json",&prepared)?;
    Ok(FixtureEpoch{directory,prepared})
}
impl FixtureEpoch {
    pub(crate) fn establish(&self,conn:&Connection)->Result<(),String>{
        let main:String=conn.query_row("PRAGMA database_list",[],|row|row.get(2)).map_err(|e|e.to_string())?;
        if Path::new(&main).canonicalize().map_err(|e|e.to_string())?!=self.prepared.database_path{
            return Err("Native acceptance connection changed its prepared SQLite file".into());
        }
        // Real production establishment, before AgentCore, host actions or SDK spawn.
        super::establish(conn,&self.prepared.database_path)?;
        let epoch=super::CURRENT.get().ok_or("Production native establishment returned no current epoch")?;
        super::platform::verify_ready(epoch)?;
        let durable=super::load(conn,&epoch.id)?;
        if super::encode(&durable)?!=super::encode(epoch)?{return Err("Ready native epoch changed its exact durable identity".into());}
        let ready=Ready{fixture:self.prepared.clone(),epoch_id:epoch.id.clone(),parent:epoch.parent.clone(),
            guardian:epoch.guardian.clone().ok_or("Ready native epoch has no actual guardian")?};
        publish(&self.directory,"ready.json",&ready)?;
        // This acknowledgement only lets the external observer retain handles.
        // It grants no authority: verify_ready checks the real guardian/job again.
        let until=Instant::now()+Duration::from_secs(20);
        loop{
            if let Ok(file)=fs::File::open(self.directory.join("observer-attached")){
                let mut text=String::new();file.take(201).read_to_string(&mut text).map_err(|e|e.to_string())?;
                if text==epoch.id{break;}
                if !text.is_empty(){return Err("Acceptance observer acknowledged another native epoch".into());}
            }
            if Instant::now()>=until{return Err("Acceptance observer did not retain the actual worker/guardian handles".into());}
            std::thread::sleep(Duration::from_millis(25));
        }
        super::platform::verify_ready(epoch)
    }
}
fn has_role(expected:&str)->bool{std::env::var(ROLE).ok().as_deref()==Some(expected)}
#[test]
#[ignore="private libtest adapter; only the native establishment subprocess invokes this role"]
fn dispatch_guardian(){
    if !has_role("guardian"){return;}
    let result=(||{
        let args=[os_env(DATABASE)?,os_env(EPOCH)?,os_env(PARENT_PID)?,os_env(PARENT_CREATED)?];
        super::guardian_args(&args)
    })();
    result.expect("The production guardian core must retain, contain and durably join its exact native owner");
}
#[test]
#[ignore="private libtest adapter; the production native guardian alone supplies the stdin gate"]
fn dispatch_pulse(){
    if !has_role("pulse"){return;}
    super::pulse_main().expect("The real job join pulse requires the production stdin gate");
}
#[derive(Serialize)]
#[serde(rename_all="camelCase")]
struct RuntimeBinding { runtime_id:String,generation:String }
#[derive(Serialize)]
#[serde(rename_all="camelCase")]
struct Joined {
    fixture:Prepared,epoch_id:String,parent:ProcessIdentity,guardian:ProcessIdentity,
    proof_id:String,native_barrier:String,runtime_bindings:Vec<RuntimeBinding>,
}
fn inspect_join()->Result<(),String>{
    let directory=output_directory()?;let prepared:Prepared=read_evidence(&directory,"prepared.json")?;
    let ready:Ready=read_evidence(&directory,"ready.json")?;
    if ready.fixture!=prepared||prepared.version!=1||prepared.case_name!=case_name()?{
        return Err("Native join inspection changed its original fixture receipt".into());
    }
    let database=prepared.database_path.canonicalize().map_err(|e|e.to_string())?;
    if database!=prepared.database_path||database.parent()!=Some(prepared.fixture_root.as_path()){
        return Err("Native join inspection changed its exact original database".into());
    }
    // Read-only: no test authority, epoch initialization, fake proof, runtime
    // registration or call to a proof-minting recovery helper occurs here.
    let conn=Connection::open_with_flags(&database,OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(|e|e.to_string())?;
    let epoch=super::load(&conn,&ready.epoch_id)?;
    if epoch.status!="joined"||epoch.parent!=ready.parent||epoch.guardian.as_ref()!=Some(&ready.guardian){
        return Err("The original exact guardian has no durable joined native epoch".into());
    }
    let proof_id=epoch.proof_id.ok_or("Native joined epoch omitted its proof ID")?;
    uuid::Uuid::parse_str(&proof_id).map_err(|_|"Native joined proof ID is malformed")?;
    let native_barrier=epoch.native_barrier.ok_or("Native joined epoch omitted its kernel barrier")?;
    if native_barrier!="job_time_limit_signaled"{return Err("Native join changed its actual kernel barrier".into());}
    let mut statement=conn.prepare("SELECT runtime_id,generation FROM dsh_native_epoch_runtimes WHERE epoch_id=?1 ORDER BY runtime_id,generation").map_err(|e|e.to_string())?;
    let runtime_bindings=statement.query_map([&ready.epoch_id],|row|Ok(RuntimeBinding{runtime_id:row.get(0)?,generation:row.get(1)?}))
        .map_err(|e|e.to_string())?.collect::<rusqlite::Result<Vec<_>>>().map_err(|e|e.to_string())?;
    publish(&directory,"joined.json",&Joined{fixture:prepared,epoch_id:ready.epoch_id,parent:epoch.parent,
        guardian:ready.guardian,proof_id,native_barrier,runtime_bindings})
}
#[test]
#[ignore="read-only post-exit evidence inspector; absence of CURRENT is intentional"]
fn inspect_fixture_join(){
    if !has_role("inspect"){return;}
    inspect_join().expect("The original guardian must have durably joined the exact native fixture epoch");
}
