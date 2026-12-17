//! SOURCE ONLY / UNCOMPILED / UNRUN, 2026-12-03.
//! Child module of the separate actual seven-case goal_input fixture.
//! Production plugin is byte-exact. A second test plugin delays/faults actual
//! native callback replies; it never seeds native/local goal authority.
use super::*;
use crate::dsh_host_actions::DshGoalInputStop;
use tokio::task::JoinSet;

const SURVIVOR: &str = "[FRIDAY_ACTUAL_LATER_STOP_OWNER]";
const SURVIVOR_READ: &str = "actual-later-stop-owner-read";
const SURVIVOR_REPLY: &str = "Synthetic later owner completed its real native read.";
const FAULT_PLUGIN: &str = include_str!("dsh_goal_input_stop_fault_fixture.mjs");
#[derive(Clone,Copy,PartialEq,Eq)]
enum StopCase { StaleReplay, QueueHeld, ClaimHeld, CommitHeld, ClaimLost, ClaimMalformed }
impl StopCase {
    fn name(self)->&'static str {match self{Self::StaleReplay=>"stale-replay",Self::QueueHeld=>"queue-held",Self::ClaimHeld=>"claim-held",Self::CommitHeld=>"commit-held",Self::ClaimLost=>"claim-lost",Self::ClaimMalformed=>"claim-malformed"}}
    fn held(self)->Option<&'static str>{match self{Self::QueueHeld=>Some("held-queue-observation"),Self::ClaimHeld=>Some("held-stop-claim"),Self::CommitHeld=>Some("held-stop-commit"),_=>None}}
    fn uncertain(self)->bool{matches!(self,Self::ClaimLost|Self::ClaimMalformed)}
}
struct StopScript { stage:usize,round:usize,held_a:bool,held_b:bool,closing:bool,events:Vec<Value>,requests:usize,reads:Vec<Value> }
struct StopProvider {base_url:String,hub:String,state:Arc<Mutex<StopScript>>,model_gate:Arc<Semaphore>,fault_gate:Arc<Semaphore>,shutdown:Option<oneshot::Sender<()>>,task:Option<JoinHandle<Result<(),String>>>}
impl StopProvider {
    async fn start()->Result<Self,String>{
        let listener=TcpListener::bind((std::net::Ipv4Addr::LOCALHOST,0)).await.map_err(|_|"Cannot bind Stop fixture")?;
        let address=listener.local_addr().map_err(|_|"Cannot inspect Stop fixture listener")?;let hub=format!("http://{address}");
        let state=Arc::new(Mutex::new(StopScript{stage:0,round:0,held_a:false,held_b:false,closing:false,events:Vec::new(),requests:0,reads:Vec::new()}));
        let model_gate=Arc::new(Semaphore::new(0));let fault_gate=Arc::new(Semaphore::new(0));let shared=state.clone();let model=model_gate.clone();let fault=fault_gate.clone();let(shutdown,mut stopped)=oneshot::channel();
        let task=tokio::spawn(async move{let mut jobs=JoinSet::new();let mut failure=None;loop{tokio::select!{
            _=&mut stopped=>break,
            result=jobs.join_next(),if !jobs.is_empty()=>match result{Some(Ok(Ok(())))=>{},Some(Ok(Err(error)))=>{failure=Some(error);break;},Some(Err(_))=>{failure=Some("Stop fixture HTTP task failed".into());break;},None=>{}},
            accepted=listener.accept()=>{let(stream,peer)=accepted.map_err(|_|"Cannot accept Stop fixture connection")?;require(peer.ip().is_loopback()&&jobs.len()<12,"Stop fixture exceeded peer/concurrency bound")?;let state=shared.clone();let model=model.clone();let fault=fault.clone();jobs.spawn(async move{timeout(Duration::from_secs(35),serve_stop_http(stream,&state,&model,&fault)).await.map_err(|_|"Stop fixture HTTP timeout".to_string())?});}
        }}jobs.abort_all();while jobs.join_next().await.is_some(){}failure.map_or(Ok(()),Err)});
        Ok(Self{base_url:format!("{hub}/v1"),hub,state,model_gate,fault_gate,shutdown:Some(shutdown),task:Some(task)})
    }
    fn events(&self)->Result<Vec<Value>,String>{Ok(self.state.lock().map_err(|_|"Stop fixture lock failed")?.events.clone())}
    async fn event(&self,kind:&str)->Result<Value,String>{timeout(Duration::from_secs(15),async{loop{if let Some(event)=self.events()?.into_iter().find(|e|e["kind"]==kind){return Ok(event);}tokio::time::sleep(Duration::from_millis(5)).await;}}).await.map_err(|_|format!("Actual Stop boundary {kind} absent"))?}
    async fn held_model(&self,later:bool)->Result<(),String>{timeout(Duration::from_secs(15),async{loop{let ready={let s=self.state.lock().map_err(|_|"Stop fixture lock failed")?;if later{s.held_b}else{s.held_a}};if ready{return Ok(());}tokio::time::sleep(Duration::from_millis(5)).await;}}).await.map_err(|_|"Actual Stop model boundary absent".to_string())?}
    fn begin_later(&self)->Result<(),String>{let mut s=self.state.lock().map_err(|_|"Stop fixture lock failed")?;s.round=1;s.stage=0;Ok(())}
    fn finish(&self)->Result<(),String>{self.state.lock().map_err(|_|"Stop fixture lock failed")?.closing=true;self.model_gate.add_permits(32);self.fault_gate.add_permits(4);Ok(())}
    async fn stop(mut self)->Result<(),String>{self.model_gate.add_permits(32);self.fault_gate.add_permits(4);if let Some(stop)=self.shutdown.take(){let _=stop.send(());}let Some(mut task)=self.task.take()else{return Ok(());};match timeout(Duration::from_secs(3),&mut task).await{Ok(result)=>result.map_err(|_|"Stop fixture provider task failed")?,Err(_)=>{task.abort();let _=task.await;Err("Stop fixture provider did not join".into())}}}
}
impl Drop for StopProvider{fn drop(&mut self){if let Some(stop)=self.shutdown.take(){let _=stop.send(());}if let Some(task)=self.task.take(){task.abort();}}}

async fn stop_http_body(stream:&mut TcpStream)->Result<Option<(String,Value)>,String>{
    let mut bytes=Vec::new();let mut buffer=[0_u8;4096];let end=loop{if let Some(pos)=bytes.windows(4).position(|x|x==b"\r\n\r\n"){require(pos<=HEADER_LIMIT,"Stop HTTP headers too large")?;break pos+4;}require(bytes.len()<=HEADER_LIMIT,"Stop HTTP headers too large")?;let n=stream.read(&mut buffer).await.map_err(|_|"Stop HTTP header read failed")?;if n==0&&bytes.is_empty(){return Ok(None);}require(n>0,"Stop HTTP request ended in headers")?;bytes.extend_from_slice(&buffer[..n]);};
    let header=std::str::from_utf8(&bytes[..end]).map_err(|_|"Stop HTTP headers not UTF-8")?;let mut lines=header.split("\r\n");let request=lines.next().ok_or("Stop HTTP first line absent")?;let path=request.strip_prefix("POST ").and_then(|v|v.strip_suffix(" HTTP/1.1")).ok_or("Stop fixture requires POST HTTP/1.1")?.to_string();let mut length=None;let mut auth=None;
    for line in lines{if let Some((name,value))=line.split_once(':'){if name.eq_ignore_ascii_case("content-length"){require(length.is_none(),"Duplicate Stop content length")?;length=Some(value.trim().parse::<usize>().map_err(|_|"Invalid Stop body length")?);}if name.eq_ignore_ascii_case("authorization"){require(auth.is_none(),"Duplicate Stop authorization")?;auth=Some(value.trim().to_string());}require(!name.eq_ignore_ascii_case("transfer-encoding"),"Stop fixture forbids transfer encoding")?;}}
    if path=="/v1/chat/completions"{require(auth.as_deref()==Some(format!("Bearer {PLACEHOLDER}").as_str()),"Stop fixture model credential was not isolated")?;}else{require(auth.is_none(),"Native bearer must not enter fixture audit")?;}
    let length=length.filter(|n|*n>0&&*n<=512*1024).ok_or("Stop fixture body length exceeded bound")?;while bytes.len()<end+length{let room=(end+length-bytes.len()).min(buffer.len());let n=stream.read(&mut buffer[..room]).await.map_err(|_|"Stop HTTP body read failed")?;require(n>0,"Stop HTTP body ended early")?;bytes.extend_from_slice(&buffer[..n]);}
    let body=serde_json::from_slice(&bytes[end..end+length]).map_err(|_|"Stop fixture body not JSON")?;Ok(Some((path,body)))
}
async fn stop_http_reply(stream:&mut TcpStream,content:&str,body:&str)->Result<(),String>{let header=format!("HTTP/1.1 200 OK\r\nContent-Type: {content}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",body.len());stream.write_all(header.as_bytes()).await.map_err(|_|"Stop HTTP response header failed")?;stream.write_all(body.as_bytes()).await.map_err(|_|"Stop HTTP response body failed")?;stream.shutdown().await.map_err(|_|"Stop HTTP response close failed".into())}
async fn serve_stop_http(mut stream:TcpStream,state:&Mutex<StopScript>,model:&Semaphore,fault:&Semaphore)->Result<(),String>{
    let Some((path,body))=stop_http_body(&mut stream).await? else {
        // Cancelling a model fetch can abandon a pooled socket before it sends
        // a request. That is not a malformed HTTP request or a provider failure.
        let mut s=state.lock().map_err(|_|"Stop fixture lock failed")?;
        require(s.events.len()<256,"Stop fixture audit exceeded bound")?;
        s.events.push(json!({"kind":"abandoned-empty-connection"}));
        return Ok(());
    };
    if path=="/fixture/audit"||path=="/fixture/hold"{require(body["kind"].as_str().is_some_and(|s|s.len()<100),"Stop audit kind invalid")?;{let mut s=state.lock().map_err(|_|"Stop fixture lock failed")?;require(s.events.len()<256,"Stop fixture audit exceeded bound")?;s.events.push(body);}
        if path=="/fixture/hold"{fault.acquire().await.map_err(|_|"Stop fault gate closed")?.forget();}return stop_http_reply(&mut stream,"application/json","{\"acknowledged\":true}").await;}
    require(path=="/v1/chat/completions"&&body["model"]==HOST_MODEL&&body["stream"]==true,"Unexpected Stop model path/identity")?;check_plugin_schema(&body)?;
    let(delta,finish,held)={let mut s=state.lock().map_err(|_|"Stop fixture lock failed")?;require(s.requests<48,"Stop model request count exceeded bound")?;s.requests+=1;
        if s.round==0{let stage=s.stage;s.stage+=1;if stage==0{require(body["messages"].as_array().is_some_and(|ms|ms.iter().any(|m|m["role"]=="user"&&text_content(&m["content"]).contains(SEED_TEXT))),"Stop fixture seed absent")?;let(a,b)=input_text(SEED_ANSWER);(a,b,false)}else{s.held_a=true;let(a,b)=input_text("Synthetic original Stop owner ended after its real cancellation.");(a,b,true)}}
        else{let stage=s.stage;s.stage+=1;match stage{
            0=>{s.held_b=true;let(a,b)=input_tool("actual-later-stop-get","get_goal",json!({}));(a,b,true)},
            1=>{require(body["messages"].as_array().is_some_and(|ms|ms.iter().any(|m|m["role"]=="user"&&text_content(&m["content"]).contains(SURVIVOR))),"Later owner did not accept its actual fresh input")?;let(a,b)=input_tool(SURVIVOR_READ,"friday_action",json!({"tool":"fs.read","argumentsJson":json!({"path":INPUT_FILE}).to_string()}));(a,b,false)},
            2=>{let reply=tool_reply(&body,SURVIVOR_READ)?;require(reply["result"]["allowed"]==true&&reply["result"]["output"]["content"]==FILE_TEXT,"Later owner native read did not return real fixture evidence")?;s.reads.push(reply);let(a,b)=input_text(SURVIVOR_REPLY);(a,b,false)},
            _=>{let(a,b)=input_text(SURVIVOR_REPLY);(a,b,!s.closing)},
        }}
    };
    if held{let mut extra=[0_u8;1];tokio::select!{
        permit=model.acquire()=>{permit.map_err(|_|"Stop model gate closed")?.forget();},
        closed=stream.read(&mut extra)=>{require(matches!(closed,Ok(0)|Err(_)),"Unexpected model bytes while response held")?;let mut s=state.lock().map_err(|_|"Stop fixture lock failed")?;require(s.events.len()<256,"Stop fixture audit exceeded bound")?;s.events.push(json!({"kind":"actual-model-socket-closed"}));return Ok(());}
    }}
    let mut response=String::new();for choice in [json!({"index":0,"delta":delta,"finish_reason":null}),json!({"index":0,"delta":{},"finish_reason":finish})]{let chunk=json!({"id":"synthetic-actual-stop-fixture","object":"chat.completion.chunk","created":1,"model":HOST_MODEL,"choices":[choice]});response.push_str(&format!("data: {chunk}\n\n"));}response.push_str("data: [DONE]\n\n");stop_http_reply(&mut stream,"text/event-stream",&response).await
}

#[tokio::test(flavor="multi_thread",worker_threads=2)]
async fn stop_fixture_serves_after_abandoned_empty_connection() -> Result<(), String> {
    let provider = StopProvider::start().await?;
    let endpoint = provider.hub.strip_prefix("http://").ok_or("Stop fixture origin is not HTTP")?;
    let mut abandoned = TcpStream::connect(endpoint).await.map_err(|_| "Cannot connect abandoned Stop fixture socket")?;
    abandoned.shutdown().await.map_err(|_| "Cannot close empty Stop fixture socket")?;
    timeout(Duration::from_secs(2), provider.event("abandoned-empty-connection")).await
        .map_err(|_| "Stop fixture did not discard its actual empty connection")??;

    let mut valid = TcpStream::connect(endpoint).await.map_err(|_| "Stop fixture no longer accepts requests")?;
    let body = json!({"kind":"valid-request-after-empty-connection"}).to_string();
    let request = format!("POST /fixture/audit HTTP/1.1\r\nHost: {endpoint}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
    valid.write_all(request.as_bytes()).await.map_err(|_| "Cannot write valid Stop fixture request")?;
    let mut response = String::new();
    timeout(Duration::from_secs(2), valid.read_to_string(&mut response)).await
        .map_err(|_| "Stop fixture did not answer after its empty connection")?
        .map_err(|_| "Cannot read actual Stop fixture response")?;
    require(response.starts_with("HTTP/1.1 200 OK\r\n") && response.ends_with("{\"acknowledged\":true}"),
        "Stop fixture did not acknowledge the next valid request")?;
    require(provider.events()?.iter().filter(|event| event["kind"] == "abandoned-empty-connection").count() == 1
        && provider.events()?.iter().any(|event| event["kind"] == "valid-request-after-empty-connection"),
        "Stop fixture lost its actual empty/valid connection observations")?;
    provider.stop().await
}

#[tokio::test(flavor="multi_thread",worker_threads=2)]
async fn stop_fixture_rejects_abandoned_partial_header() -> Result<(), String> {
    let provider = StopProvider::start().await?;
    let endpoint = provider.hub.strip_prefix("http://").ok_or("Stop fixture origin is not HTTP")?;
    let mut partial = TcpStream::connect(endpoint).await.map_err(|_| "Cannot connect partial Stop fixture socket")?;
    partial.write_all(b"POST /fixture/audit HTTP/1.1\r\n").await.map_err(|_| "Cannot write partial Stop header")?;
    partial.shutdown().await.map_err(|_| "Cannot close partial Stop header")?;
    timeout(Duration::from_secs(2), async {
        while !provider.task.as_ref().is_some_and(|task| task.is_finished()) {
            tokio::task::yield_now().await;
        }
    }).await.map_err(|_| "Stop fixture hid its malformed partial-header failure")?;
    require(provider.stop().await.err().as_deref() == Some("Stop HTTP request ended in headers"),
        "Partial Stop HTTP headers must remain an explicit fixture failure")
}

async fn stop_runtime(executable:&Path,fixture:&OwnedFixture,provider:&StopProvider,manager:&DshManager,agent:&AgentCore,session:&str,sdk:&str,case:StopCase)->Result<String,String>{
    let profile=ProviderProfile{request_headers: Vec::new(),
        id:"actual-native-stop-fixture".into(),name:"Isolated actual Stop fault fixture".into(),base_url:provider.base_url.clone(),model:HOST_MODEL.into(),light_model:HOST_MODEL.into(),api_mode:"chat".into(),has_key:false,fallback:false};
    agent.glm.lock().map_err(|_|"Stop credential isolation failed")?.isolated_credentials=true;let mut fleet=crate::providers::models::get_default_models_fleet();require(!fleet.is_empty(),"Stop model fleet empty")?;let mut model=fleet.remove(0);model.id=profile.id.clone();model.provider=format!("profile:{}",profile.id);model.name=profile.model.clone();model.base_url=profile.base_url.clone();model.api_key=None;agent.router.lock().map_err(|_|"Stop router isolation failed")?.models=vec![model];
    let source=FAULT_PLUGIN.replace("__FRIDAY_FIXTURE_HUB_JSON__",&serde_json::to_string(&provider.hub).map_err(|e|e.to_string())?).replace("__FRIDAY_FIXTURE_MODE_JSON__",&serde_json::to_string(case.name()).map_err(|e|e.to_string())?);let path=fixture.home.join("actual-stop-response-fault-fixture.mjs");std::fs::write(&path,source).map_err(|_|"Cannot write owned Stop companion plugin")?;let url=reqwest::Url::from_file_path(&path).map_err(|_|"Cannot address Stop companion plugin")?.to_string();let mut binding=DshProviderBinding::prepare_keyless_for_test(&profile,&fixture.home)?;binding.enable_test_plugin(&url)?;let fingerprint=binding.identity.fingerprint()?;
    {let db=agent.db.lock().map_err(|_|"Stop DB lock failed")?;db.save_setting("desktop_settings_v2",&json!({"profiles":[profile.clone()]}).to_string()).map_err(|e|e.to_string())?;db.workspace_save("project",&json!({"id":PROJECT_ID,"name":"Actual Stop fixture project","rootPath":fixture.workspace.to_string_lossy()})).map_err(|e|e.to_string())?;
        db.create_dsh_session(DshSessionRecord{
            runtime_config: None,id:session.into(),sdk_session_id:sdk.into(),project_id:Some(PROJECT_ID.into()),root:Some(fixture.workspace.to_string_lossy().into_owned()),profile:UPSTREAM_PROFILE.into(),provider:profile.id.clone(),model:profile.model.clone(),provider_fingerprint:Some(fingerprint),name:"Actual Stop fixture".into(),status:DshSessionStatus::Created,created_at:0,updated_at:0,revision:0}).map_err(|e|e.to_string())?;}
    let started=manager.start(DshStartParams{runtime_path:executable.to_string_lossy().into_owned(),profile:UPSTREAM_PROFILE.into(),dsh_home:Some(fixture.home.to_string_lossy().into_owned()),cwd:fixture.workspace.to_string_lossy().into_owned(),provider:PROVIDER_ROUTE.into(),model:HOST_MODEL.into(),approval_requests:true},binding).await?;require(started.running&&started.initialized,"Actual Stop runtime failed to initialize")?;let mut exact=false;walk_owned(&fixture.home,|p|{if p.extension().is_some_and(|e|e=="mjs"){exact|=std::fs::read(p).map_err(|_|"Cannot read staged actual Stop plugin")?.as_slice()==include_bytes!("dsh_host_plugin.mjs");}Ok(())})?;require(exact,"Stop fixture changed or omitted production host plugin bytes")?;started.runtime_id.ok_or("Actual Stop runtime identity absent".into())
}
fn stop_intent(c:&InputCapture,id:&str)->Result<DshGoalInputStop,String>{serde_json::from_value(json!({"runtimeId":c.runtime,"runtimeGeneration":c.generation,"sessionId":c.session,"sdkSessionId":c.sdk,"projectId":PROJECT_ID,"runId":c.run,"ticketId":c.ticket,"requestId":id})).map_err(|e|e.to_string())}
fn successor_checkpoint(database:&Mutex<Database>,c:&InputCapture,attempt:&str)->Result<Value,String>{
    let db=database.lock().map_err(|_|"Stop successor checkpoint DB lock failed")?;
    let(session,runtime,generation,occupied,raw_run):(String,String,String,bool,String)=db.conn.query_row(
        "SELECT session_id,runtime_id,runtime_generation,occupied,record FROM dsh_goal_runs WHERE id=?1",
        rusqlite::params![c.run],|row|Ok((row.get(0)?,row.get(1)?,row.get(2)?,row.get(3)?,row.get(4)?))).map_err(|e|e.to_string())?;
    let raw_mirror:String=db.conn.query_row("SELECT record FROM dsh_goal_mirrors WHERE session_id=?1",
        rusqlite::params![c.session],|row|row.get(0)).map_err(|e|e.to_string())?;
    let run:Value=serde_json::from_str(&raw_run).map_err(|e|e.to_string())?;
    let mirror:Value=serde_json::from_str(&raw_mirror).map_err(|e|e.to_string())?;
    let ticket=read_json(&db.conn,"SELECT record FROM dsh_goal_inputs WHERE ticket_id=?1",&c.ticket)?;
    let runs:i64=db.conn.query_row("SELECT COUNT(*) FROM dsh_goal_runs",[],|row|row.get(0)).map_err(|e|e.to_string())?;
    let occupied_runs:i64=db.conn.query_row("SELECT COUNT(*) FROM dsh_goal_runs WHERE occupied=1",[],|row|row.get(0)).map_err(|e|e.to_string())?;
    let requests:i64=db.conn.query_row("SELECT COUNT(*) FROM dsh_goal_requests",[],|row|row.get(0)).map_err(|e|e.to_string())?;
    let resumes:i64=db.conn.query_row("SELECT COUNT(*) FROM dsh_goal_requests WHERE json_extract(record,'$.public.operation.kind')='resume'",[],|row|row.get(0)).map_err(|e|e.to_string())?;
    let attempted_requests:i64=db.conn.query_row("SELECT COUNT(*) FROM dsh_goal_requests WHERE request_id=?1",
        rusqlite::params![attempt],|row|row.get(0)).map_err(|e|e.to_string())?;
    Ok(json!({"run":run,"mirror":mirror,"rawRun":raw_run,"rawMirror":raw_mirror,
        "runColumns":{"sessionId":session,"runtimeId":runtime,"runtimeGeneration":generation,"occupied":occupied},
        "ticketOwner":ticket["owner"],"ticketAddress":ticket["address"],"ticketId":ticket["ticketId"],
        "runs":runs,"occupiedRuns":occupied_runs,"requests":requests,"resumes":resumes,"attemptedRequests":attempted_requests}))
}
fn denied_successor(actions:&DshHostActions,database:&Mutex<Database>,c:&InputCapture,expect_reconciliation:bool)->Result<(),String>{
    let snapshot=actions.goal_snapshot(&c.session,Some(PROJECT_ID))?;
    require(!snapshot.stale&&snapshot.session_id==c.session&&snapshot.project_id.as_deref()==Some(PROJECT_ID)
        &&snapshot.run.as_ref().is_some_and(|r|r.id==c.run)&&snapshot.reconcile_required==expect_reconciliation,
        "Held Stop lost its exact live occupied owner or expected reconciliation state")?;
    let goal=snapshot.goal.ok_or("Held Stop lost actual goal")?;
    let attempt=uuid::Uuid::now_v7().to_string();
    let before=successor_checkpoint(database,c,&attempt)?;
    let owner=&before["run"]["owner"];
    require(owner.is_object()&&owner==&before["mirror"]["owner"]&&owner==&before["ticketOwner"]
        &&owner["runtimeId"]==c.runtime&&owner["runtimeGeneration"]==c.generation
        &&owner["sessionId"]==c.session&&owner["sdkSessionId"]==c.sdk&&owner["projectId"]==PROJECT_ID
        &&["root","expectedProjectRoot","providerId","providerFingerprint"].iter().all(|field|owner[*field].as_str().is_some_and(|v|!v.is_empty())),
        "Stop run, mirror and captured ticket do not share their complete original native owner")?;
    require(before["runColumns"]==json!({"sessionId":c.session,"runtimeId":c.runtime,"runtimeGeneration":c.generation,"occupied":true})
        &&before["run"]["public"]["id"]==c.run&&before["run"]["occupied"]==true
        &&before["runs"]==1&&before["occupiedRuns"]==1&&before["requests"]==2&&before["resumes"]==0&&before["attemptedRequests"]==0
        &&before["ticketId"]==c.ticket&&before["ticketAddress"]["runtimeId"]==c.runtime
        &&before["ticketAddress"]["runtimeGeneration"]==c.generation&&before["ticketAddress"]["sdkSessionId"]==c.sdk&&before["ticketAddress"]["runId"]==c.run
        &&before["run"]["public"]["goalId"]==goal.id&&before["run"]["public"]["goalRevision"]==goal.revision
        &&before["mirror"]["goal"]["id"]==goal.id&&before["mirror"]["goal"]["revision"]==goal.revision
        &&before["mirror"]["reconcileRequired"]==expect_reconciliation,
        "Stop successor refusal lacks the exact occupied run, goal reference, ticket or request ledger")?;
    if expect_reconciliation{
        require(before["run"]["public"]["state"]=="reconcile_required"&&!before["run"]["public"]["revokedAt"].is_null()
            &&before["mirror"]["goal"]["activation"]=="disarmed",
            "Malformed claim did not quarantine and disarm its same occupied native owner")?;
    }
    let result=actions.goal_submit(&c.runtime,&c.session,Some(PROJECT_ID),&attempt,DshGoalOperation::Resume{goal_id:goal.id,revision:goal.revision});
    let error=result.err().ok_or("A successor acquired native authority before the held Stop joined")?;
    // Resume validates the current mirror before trying to acquire a run. The
    // malformed claim has already committed reconciliation; held/lost replies
    // still reach the occupied-owner guard. Require each exact native path.
    let expected=if expect_reconciliation{"Refresh the exact current-runtime goal before changing it"}else{"The conversation already has an owned or uncertain goal"};
    require(error==expected,&format!("Resume failed outside its expected native refusal path: {error}"))?;
    require(successor_checkpoint(database,c,&attempt)?==before,
        "Refused successor changed the raw native run/mirror, captured owner or run/request counts")?;
    let after=actions.goal_snapshot(&c.session,Some(PROJECT_ID))?;
    require(!after.stale&&after.run.as_ref().is_some_and(|r|r.id==c.run)&&after.reconcile_required==expect_reconciliation,
        "Refused successor changed the exact current owner or reconciliation state")
}
async fn stopped_joined(actions:&DshHostActions,c:&InputCapture,id:&str)->Result<Value,String>{let input=stop_intent(c,id)?;timeout(Duration::from_secs(25),async{loop{let view=as_value(actions.goal_input_stop(input.clone())?)?;if view["workJoined"]==true{require(view["senderClosed"]==true&&view["request"]["status"]=="succeeded"&&view["unconfirmedReason"].is_null(),"Actual Stop released without its successful request/sender/work joins")?;return Ok(view);}tokio::time::sleep(Duration::from_millis(10)).await;}}).await.map_err(|_|"Actual Stop did not join its original owner".to_string())?}
async fn later_owner(provider:&StopProvider,actions:&DshHostActions,agent:&AgentCore,c:&InputCapture,case:StopCase)->Result<InputCapture,String>{
    provider.begin_later()?;let snapshot=actions.goal_snapshot(&c.session,Some(PROJECT_ID))?;require(snapshot.run.is_none()&&!snapshot.reconcile_required,"Later Resume bypassed an unjoined or uncertain native owner")?;let goal=snapshot.goal.ok_or("Actual stopped goal absent")?;let id=uuid::Uuid::now_v7().to_string();let created=actions.goal_submit(&c.runtime,&c.session,Some(PROJECT_ID),&id,DshGoalOperation::Resume{goal_id:goal.id,revision:goal.revision})?;
    let later=InputCapture{runtime:c.runtime.clone(),generation:c.generation.clone(),session:c.session.clone(),sdk:c.sdk.clone(),run:created.run_id.ok_or("Actual Resume did not acquire its native run")?,ticket:uuid::Uuid::now_v7().to_string(),mode:"steer",voice:false,text:format!("{SURVIVOR} Read the fixture-owned file under this later goal run.")};require(later.run!=c.run,"Resume reused old Stop owner")?;wait_request(actions,&later,&id).await?;provider.held_model(true).await?;
    if case==StopCase::StaleReplay{let replayed=provider.event("stale-stop-replayed").await?;let returned=provider.event("stale-stop-returned-to-poll").await?;require(replayed["runId"]==c.run&&replayed["at"].as_i64().zip(replayed["expiresAt"].as_i64()).is_some_and(|(at,expiry)|at<expiry)&&returned["local"]["goal"]["activation"]=="armed"&&returned["local"]["goal"]==replayed["local"]["goal"],"Authentic unexpired stale Stop changed the later local goal")?;}
    actions.goal_input_submit(later.submit()?,false)?;wait_input(actions,&agent.db,&later,|v,r|v["inserted"]==true&&r["dispatchOutcome"]=="returned").await?;provider.model_gate.add_permits(1);
    let(view,_)=wait_input(actions,&agent.db,&later,|v,_|v["accepted"]==true&&v["turnEnded"]==true&&v["progress"]["responseText"]==SURVIVOR_REPLY).await?;let actions_now=actions.list(&later.session,Some(PROJECT_ID))?;let action=actions_now.iter().find(|a|a.call_id==SURVIVOR_READ&&a.runtime_id==later.runtime).ok_or("Later owner lacks real native read action")?;
    let later_record=input_record(&agent.db,&later)?;
    require(action.status=="completed"&&action.session_id==later.session&&action.sdk_session_id==later.sdk&&action.tool=="fs.read"&&action.member_binding_id.is_none()&&action.result.as_ref().is_some_and(|r|r.allowed&&r.output["content"]==FILE_TEXT)&&view["progress"]["association"]=="exact"&&view["progress"]["actionIds"]==json!([action.id])&&view["progress"]["batchTicketIds"]==json!([later.ticket])&&view["progress"]["batchMessageIds"]==json!([later_record["messageId"]]),"Later owner action/result/attribution did not survive old Stop")?;
    {
        let db=agent.db.lock().map_err(|_|"Stop later-owner DB lock failed")?;
        let native_run=db.request_run(&action.request_id).map_err(|e|e.to_string())?.ok_or("Later read lacks a real native request run")?;
        require(action.run_id.as_deref()==Some(native_run.id.as_str())&&native_run.status=="completed"&&native_run.thread_id==format!("harness-{}",later.session),"Later read lost its native execution receipt")?;
        let mapped:String=db.conn.query_row("SELECT run_id FROM dsh_goal_calls WHERE runtime_id=?1 AND runtime_generation=?2 AND sdk_session_id=?3 AND call_id=?4",rusqlite::params![later.runtime,later.generation,later.sdk,SURVIVOR_READ],|row|row.get(0)).map_err(|e|e.to_string())?;
        require(mapped==later.run&&mapped!=c.run,"Later read was credited through the original stopped goal")?;
    }
    let snapshot=actions.goal_snapshot(&later.session,Some(PROJECT_ID))?;require(snapshot.run.as_ref().is_some_and(|r|r.id==later.run&&r.revoked_at.is_none())&&!snapshot.reconcile_required,"Old Stop revoked or quarantined later native owner")?;let goal=snapshot.goal.ok_or("Later goal disappeared")?;let id=uuid::Uuid::now_v7().to_string();actions.goal_submit(&later.runtime,&later.session,Some(PROJECT_ID),&id,DshGoalOperation::Complete{goal_id:goal.id,revision:goal.revision})?;wait_request(actions,&later,&id).await?;provider.finish()?;wait_released(actions,&later).await?;Ok(later)
}
async fn run_stop_case(executable:&Path,case:StopCase)->Result<(),String>{
    let mut fixture=OwnedFixture::create()?;let path=fixture.root.join("actual-stop.sqlite");let database=Arc::new(Mutex::new(Database::open(&path).map_err(|e|e.to_string())?));
    let epoch=crate::dsh_native_epoch::acceptance::prepare_fixture(&fixture.root,&path)?;
    fixture.retain_for_native_epoch=true;
    epoch.establish(&database.lock().map_err(|_|"Stop native epoch DB lock failed")?.conn)?;
    database.lock().map_err(|_|"Stop DB model isolation lock failed")?.conn.execute("DELETE FROM ai_models",[]).map_err(|e|e.to_string())?;let agent=Arc::new(AgentCore::new(database.clone(),GlmConfig::default()));let actions=Arc::new(DshHostActions::new(agent.clone())?);let manager=DshManager::with_host_actions(database.clone(),actions.clone());let provider=StopProvider::start().await?;let session=format!("friday-stop-{}",uuid::Uuid::now_v7());let sdk=format!("sdk-stop-{}",uuid::Uuid::now_v7());std::fs::write(fixture.workspace.join(INPUT_FILE),FILE_TEXT).map_err(|_|"Cannot write owned Stop evidence file")?;
    let exercise=timeout(Duration::from_secs(150),async{
        let runtime=stop_runtime(executable,&fixture,&provider,&manager,&agent,&session,&sdk,case).await?;let directory=fixture.workspace.to_string_lossy();let seed=manager.prompt_in_directory(&runtime,sdk.clone(),&directory,SEED_TEXT.into()).await?;owned_prompt_turn(&manager,&runtime,&sdk,&seed)?;wait_stage(&manager,&runtime,&sdk,&directory).await?;completed_prompt_turn(&manager,&runtime,&sdk,&seed,SEED_ANSWER,&[])?;
        let id=uuid::Uuid::now_v7().to_string();let made=actions.goal_submit(&runtime,&session,Some(PROJECT_ID),&id,DshGoalOperation::Create{objective:"Wait for exact desktop input and retain real native ownership until Stop joins.".into(),max_goal_rounds:Some(12)})?;let c=InputCapture{runtime,generation:made.runtime_generation,session:session.clone(),sdk:sdk.clone(),run:made.run_id.ok_or("Actual Stop goal run absent")?,ticket:uuid::Uuid::now_v7().to_string(),mode:"followup",voice:false,text:"Preserve this real pending human input until the captured owner ends.".into()};wait_request(&actions,&c,&id).await?;
        if case==StopCase::QueueHeld{provider.event("held-queue-observation").await?;}else{provider.held_model(false).await?;}
        actions.goal_input_submit(c.submit()?,false)?;wait_input(&actions,&database,&c,|v,r|v["inserted"]==true&&r["dispatchOutcome"]=="returned").await?;let stop_id=uuid::Uuid::now_v7().to_string();let input=stop_intent(&c,&stop_id)?;let original=as_value(actions.goal_input_stop(input.clone())?)?;require(original["runId"]==c.run&&original["ticketId"]==c.ticket&&original["requestId"]==stop_id,"Actual atomic Stop changed its original captured input")?;
        if let Some(boundary)=case.held(){let event=provider.event(boundary).await?;require(event["runId"]==c.run&&event["local"]["sdkSessionId"]==c.sdk,"Held callback belongs to another native owner")?;
            require(event["local"]["goal"]["activation"]==if case==StopCase::CommitHeld{"disarmed"}else{"armed"},"Stop local mutation crossed the held authentic claim boundary")?;
            if case==StopCase::QueueHeld{require(event["nativeReturned"]==true,"Held queue predecessor was not a successful actual native observation")?;provider.event("stop-delivered").await?;require(!provider.events()?.iter().any(|e|e["kind"]=="stop-claim-called"),"Queued Stop claimed before its real observation predecessor resolved")?;}denied_successor(&actions,&database,&c,false)?;require(!actions.goal_input_stop(input.clone())?.work_joined,"A held queue/claim/commit reply was mistaken for completed work joins")?;provider.fault_gate.add_permits(1);}
        let mut captures=vec![c.clone()];
        if case.uncertain(){let faulted=provider.event("stop-claim-faulted").await?;require(faulted["runId"]==c.run&&faulted["local"]["goal"]["activation"]=="armed","Claim fault did not precede local Stop mutation on the same exact owner")?;let local=provider.event("local-after-claim-fault").await?;require(local["local"]["sdkSessionId"]==c.sdk&&local["local"]["goal"]["activation"]=="disarmed","Same-run lost/malformed actual claim was not locally fail-closed")?;if case==StopCase::ClaimMalformed{provider.event("stop-commit-native-returned").await?;}provider.event("poll-after-claim-fault").await?;denied_successor(&actions,&database,&c,case==StopCase::ClaimMalformed)?;let receipt=actions.goal_input_stop(input.clone())?;require(!receipt.work_joined&&receipt.request.run_id.as_deref()==Some(c.run.as_str()),"Ambiguous same-run claim released or retargeted its occupied owner")?;require(actions.goal_input_submit(InputCapture{ticket:uuid::Uuid::now_v7().to_string(),..c.clone()}.submit()?,false).is_err(),"Ambiguous Stop reopened occupied input dispatch")?;
        }else{let stopped=stopped_joined(&actions,&c,&stop_id).await?;let old=input_record(&database,&c)?;let view=input_view(&actions,&c,true)?;require(view["senderClosed"]==true&&view["accepted"]==false&&old["closeItem"]["outcome"]=="removed"&&stopped["workJoined"]==true,"Actual Stop did not remove/join the pending original input")?;let later=later_owner(&provider,&actions,&agent,&c,case).await?;require(durable_facts(&old)==durable_facts(&input_record(&database,&c)?),"Later goal rewrote old captured input evidence")?;captures.push(later);}
        let events=provider.events()?;require(events.iter().filter(|e|e["kind"]=="stop-claim-called").count()==1,"Actual Stop claim was duplicated or bypassed")?;require(events.iter().filter(|e|e["kind"]=="stop-commit-called").count()==usize::from(case!=StopCase::ClaimLost),"Actual Stop commit replay/bypass mismatch")?;Ok::<Vec<InputCapture>,String>(captures)
    }).await.map_err(|_|"Actual Stop acceptance exceeded 150 seconds".to_string()).and_then(|r|r);
    provider.fault_gate.add_permits(8);let status=manager.status().await;let stopped=manager.stop().await;let provider_stopped=provider.stop().await;let secrets=no_persisted_placeholder(&fixture.home);let captures=exercise.map_err(|e|format!("{e}; actual runtime={}; diagnostics={:?}; native cleanup={:?}; fixture cleanup={:?}",status.running,status.diagnostics,stopped.as_ref().err(),provider_stopped.as_ref().err()))?;stopped?;provider_stopped?;secrets?;require(!manager.status().await.running,"Actual Stop fixture manager survived cleanup")?;
    for c in &captures{require(input_lane(&database,c)?["runtimeJoinProof"].as_str().is_some_and(|s|!s.is_empty()),"Stop fixture lacks actual generation sender join")?;}let records:Vec<_>=captures.iter().map(|c|input_record(&database,c)).collect::<Result<_,_>>()?;drop(manager);drop(actions);drop(agent);drop(database);let reopened=rusqlite::Connection::open(&path).map_err(|e|e.to_string())?;for(c,before)in captures.iter().zip(records){let after=read_json(&reopened,"SELECT record FROM dsh_goal_inputs WHERE ticket_id=?1",&c.ticket)?;require(durable_facts(&before)==durable_facts(&after),"Stop input evidence changed on real SQLite reopen")?;}Ok(())
}
macro_rules! actual_stop_case{($name:ident,$case:ident)=>{#[tokio::test(flavor="multi_thread",worker_threads=2)]#[ignore="SOURCE ONLY UNRUN; exact pinned SDK, byte-exact production plugin and separate response-fault companion"]async fn $name(){let executable=pinned_executable().expect("Require existing exact hash-pinned SDK; never download");Box::pin(run_stop_case(&executable,StopCase::$case)).await.expect("Actual Stop must preserve its captured authority through real callback/queue/work joins");}};}
actual_stop_case!(pinned_runtime_goal_input_stop_stale_delivery_after_later_resume,StaleReplay);
actual_stop_case!(pinned_runtime_goal_input_stop_queued_predecessor_blocks_owner_switch,QueueHeld);
actual_stop_case!(pinned_runtime_goal_input_stop_claim_await_blocks_owner_switch,ClaimHeld);
actual_stop_case!(pinned_runtime_goal_input_stop_commit_await_blocks_owner_switch,CommitHeld);
actual_stop_case!(pinned_runtime_goal_input_stop_same_owner_lost_claim,ClaimLost);
actual_stop_case!(pinned_runtime_goal_input_stop_same_owner_malformed_claim,ClaimMalformed);
