//! UNINTEGRATED / UNEXECUTED. Witness-loss repair uses a native kernel counter,
//! not a wall-clock-derived boot identifier or the user's restart assertion.
//! Trust boundary: this corroborates restart only for one trusted local Windows
//! installation with a journal that has not been copied, imported or restored
//! alongside a VM/timebase snapshot. UUID/install metadata is not a unique OS
//! incarnation identity. Such deployment cases require independent native
//! proof and remain outside this candidate's automatic recovery authority.
use super::*;
#[derive(Clone,Serialize,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
struct Checkpoint{id:String,epoch_id:String,witness_epoch_id:String,system:SystemContext,tick_ms:u64}
#[derive(Serialize,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
struct Proof{id:String,checkpoint:Checkpoint,observing_epoch_id:String,observed_system:SystemContext,observed_tick_ms:u64}
pub(super) fn schema(conn:&Connection)->Result<(),String>{conn.execute_batch("CREATE TABLE IF NOT EXISTS dsh_native_restart_checkpoints(epoch_id TEXT PRIMARY KEY,record TEXT NOT NULL CHECK(json_valid(record)));CREATE TABLE IF NOT EXISTS dsh_native_restart_proofs(epoch_id TEXT PRIMARY KEY,proof_id TEXT NOT NULL UNIQUE,record TEXT NOT NULL CHECK(json_valid(record)));").map_err(|e|e.to_string())}
fn valid_transition(old:&Epoch,checkpoint:&Checkpoint,observing_epoch:&str,system:&SystemContext,tick_ms:u64)->bool{
    old.id==checkpoint.epoch_id&&old.id!=observing_epoch&&checkpoint.witness_epoch_id!=observing_epoch
        &&old.system.as_ref().is_some_and(|saved|saved.same_system(&checkpoint.system)&&saved.same_system(system))
        &&checkpoint.system.last_boot_100ns!=system.last_boot_100ns
        &&tick_ms<checkpoint.tick_ms
}
pub(super) fn proof_exists(conn:&Connection,old:&Epoch,id:&str)->Result<bool,String>{
    let raw:Option<String>=conn.query_row("SELECT record FROM dsh_native_restart_proofs WHERE epoch_id=?1 AND proof_id=?2",params![old.id,id],|r|r.get(0)).optional().map_err(|e|e.to_string())?;
    let Some(raw)=raw else{return Ok(false);};let proof:Proof=serde_json::from_str(&raw).map_err(|_|"Native restart evidence is unreadable")?;
    Ok(proof.id==id&&valid_transition(old,&proof.checkpoint,&proof.observing_epoch_id,&proof.observed_system,proof.observed_tick_ms))
}
pub(super) fn prove_or_checkpoint(conn:&Connection,old:&Epoch)->Result<String,String>{
    if let Some(id)=conn.query_row("SELECT proof_id FROM dsh_native_restart_proofs WHERE epoch_id=?1",params![old.id],|r|r.get::<_,String>(0)).optional().map_err(|e|e.to_string())?{return if proof_exists(conn,old,&id)?{Ok(id)}else{Err("Native restart proof disagrees with its exact epoch".into())};}
    #[cfg(windows)]{
        let current=CURRENT.get().ok_or("No current native epoch can observe restart recovery")?;
        let system=current.system.as_ref().ok_or("Local Windows restart evidence is unavailable. Keep the interrupted owner quarantined; do not replay it")?;
        if !old.system.as_ref().is_some_and(|saved|saved.same_system(system)){return Err("The old epoch has no matching local Windows machine/installation witness; it needs a reviewed native repair".into());}
        let tick=platform::uptime_ms();
        let raw:Option<String>=conn.query_row("SELECT record FROM dsh_native_restart_checkpoints WHERE epoch_id=?1",params![old.id],|r|r.get(0)).optional().map_err(|e|e.to_string())?;
        if let Some(raw)=raw{let checkpoint:Checkpoint=serde_json::from_str(&raw).map_err(|_|"Native restart checkpoint is unreadable")?;
            if valid_transition(old,&checkpoint,&current.id,system,tick){
                let proof=Proof{id:uuid::Uuid::now_v7().to_string(),checkpoint,observing_epoch_id:current.id.clone(),observed_system:system.clone(),observed_tick_ms:tick};
                conn.execute("INSERT INTO dsh_native_restart_proofs(epoch_id,proof_id,record)VALUES(?1,?2,?3)",params![old.id,proof.id,encode(&proof)?]).map_err(|e|e.to_string())?;return Ok(proof.id);
            }
        }
        // This checkpoint proves nothing yet. Reopening the app, sleep, clock
        // changes or a typed confirmation cannot cause a monotonic rollback.
        let checkpoint=Checkpoint{id:uuid::Uuid::now_v7().to_string(),epoch_id:old.id.clone(),witness_epoch_id:current.id.clone(),system:system.clone(),tick_ms:tick};
        conn.execute("INSERT INTO dsh_native_restart_checkpoints(epoch_id,record)VALUES(?1,?2)ON CONFLICT(epoch_id)DO UPDATE SET record=excluded.record",params![old.id,encode(&checkpoint)?]).map_err(|e|e.to_string())?;
        Err(format!("The old guardian has no durable join. A local restart checkpoint was saved at {tick}ms Windows uptime. Use Windows Restart, reopen FRIDAY, inspect this disarmed goal and request recovery before that uptime elapses. If the window is missed, request preview to refresh the checkpoint and restart again. This never restarts Windows for you, replays work or treats earlier side effects as undone."))
    }
    #[cfg(not(windows))]{Err("Native restart recovery requires Windows evidence".into())}
}
#[cfg(test)]mod tests{
    use super::*;
    fn system(boot:u64)->SystemContext{SystemContext{machine_uuid:"11111111-2222-3333-4444-555555555555".into(),windows_directory:"C:\\Windows".into(),system_drive:"C:".into(),install_date:"fixed-installation".into(),last_boot_100ns:boot}}
    fn fixture()->(Epoch,Checkpoint){let s=system(10);let epoch=Epoch{id:"old".into(),parent:ProcessIdentity{pid:4,created_100ns:7},guardian:Some(ProcessIdentity{pid:5,created_100ns:8}),job_name:"Local\\FRIDAY-native-epoch-old".into(),status:"reaping".into(),created_at:1,joined_at:None,proof_id:None,native_barrier:None,system:Some(s.clone())};let checkpoint=Checkpoint{id:"checkpoint".into(),epoch_id:"old".into(),witness_epoch_id:"before-restart".into(),system:s,tick_ms:100_000};(epoch,checkpoint)}
    #[test]fn changed_boot_wall_time_without_tick_rollback_is_not_proof(){let(old,c)=fixture();assert!(!valid_transition(&old,&c,"after",&system(20),100_001));}
    #[test]fn app_reopen_sleep_or_current_epoch_cannot_prove_restart(){let(old,c)=fixture();assert!(!valid_transition(&old,&c,"after",&system(10),100_001));assert!(!valid_transition(&old,&c,"before-restart",&system(20),1));}
    #[test]fn exact_system_native_tick_rollback_and_changed_boot_corroborate_restart(){let(old,c)=fixture();assert!(valid_transition(&old,&c,"after",&system(20),1));let mut other=system(20);other.machine_uuid="other-machine".into();assert!(!valid_transition(&old,&c,"after",&other,1));}
    #[test]fn missed_restart_window_fails_closed_instead_of_assuming_reboot(){let(old,c)=fixture();assert!(!valid_transition(&old,&c,"after",&system(20),100_000));}
}
