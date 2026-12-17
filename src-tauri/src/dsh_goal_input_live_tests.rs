//! SOURCE-ONLY / UNCOMPILED / UNRUN acceptance candidate, 2026-12-03.
//! Actual pinned SDK, embedded production plugin and private native callbacks.
//! Only loopback model replies are scripted. Never synthesize source/admission,
//! claim, action/run/message rows, or cleanup receipts. Voice means native
//! voice-origin submission; ASR/UI, atomic Stop and child attribution are separate.

use super::*;
use crate::dsh_host_actions::{DshGoalInputGet, DshGoalInputList, DshGoalInputSubmit, DshGoalOperation};
use sha2::{Digest, Sha256};
use tokio::sync::Semaphore;

const INPUT_FILE: &str = "occupied-input.txt";
const FILE_TEXT: &str = "Fixture-owned occupied input evidence.";
const SEED_TEXT: &str = "Reply once to initialize this isolated session. Do not use tools.";
const SEED_ANSWER: &str = "Synthetic goal-input seed complete.";
const ORIGINAL_ANSWER: &str = "Synthetic original goal round complete.";
const INPUT_ANSWER: &str = "Synthetic occupied input read complete.";
const INITIAL_INSPECT: &str = "occupied-input-initial-goal";
const READ_CALL: &str = "occupied-input-native-read";
const FINAL_INSPECT: &str = "occupied-input-final-goal";
const COMPLETE_CALL: &str = "occupied-input-complete-goal";

#[derive(Clone, Copy)]
struct InputCase { mode: &'static str, voice: bool, close_pending: bool }
#[derive(Clone)]
struct InputCapture {
    runtime: String, generation: String, session: String, sdk: String,
    run: String, ticket: String, mode: &'static str, voice: bool, text: String,
}
impl InputCapture {
    fn submit(&self) -> Result<DshGoalInputSubmit, String> {
        serde_json::from_value(json!({"runtimeId":self.runtime,"runtimeGeneration":self.generation,
            "sessionId":self.session,"sdkSessionId":self.sdk,"projectId":PROJECT_ID,
            "runId":self.run,"requestId":self.ticket,"mode":self.mode,"text":self.text})).map_err(|e|e.to_string())
    }
    fn get(&self, include: bool) -> Result<DshGoalInputGet, String> {
        serde_json::from_value(json!({"runtimeId":self.runtime,"runtimeGeneration":self.generation,
            "sessionId":self.session,"sdkSessionId":self.sdk,"projectId":PROJECT_ID,
            "runId":self.run,"ticketId":self.ticket,"includeText":include})).map_err(|e|e.to_string())
    }
    fn list(&self, include: bool) -> Result<DshGoalInputList, String> {
        serde_json::from_value(json!({"sessionId":self.session,"sdkSessionId":self.sdk,"projectId":PROJECT_ID,
            "runId":self.run,"beforeSequence":null,"limit":10,"includeText":include})).map_err(|e|e.to_string())
    }
}
fn as_value<T: serde::Serialize>(item: T) -> Result<Value, String> { serde_json::to_value(item).map_err(|e|e.to_string()) }
fn input_view(actions: &DshHostActions, c: &InputCapture, include: bool) -> Result<Value, String> {
    as_value(actions.goal_input_get(c.get(include)?)?)
}
fn read_json(conn: &rusqlite::Connection, sql: &str, id: &str) -> Result<Value, String> {
    let raw: String = conn.query_row(sql, rusqlite::params![id], |row| row.get(0)).map_err(|e|e.to_string())?;
    serde_json::from_str(&raw).map_err(|e|e.to_string())
}
fn input_record(db: &Mutex<Database>, c: &InputCapture) -> Result<Value, String> {
    let db = db.lock().map_err(|_|"Input fixture DB lock failed")?;
    read_json(&db.conn,"SELECT record FROM dsh_goal_inputs WHERE ticket_id=?1",&c.ticket)
}
fn input_lane(db: &Mutex<Database>, c: &InputCapture) -> Result<Value, String> {
    let db = db.lock().map_err(|_|"Input fixture DB lock failed")?;
    read_json(&db.conn,"SELECT record FROM dsh_goal_input_lanes WHERE run_id=?1",&c.run)
}
fn input_digest(text: &str) -> String {
    let mut hash=Sha256::new();hash.update(b"friday-goal-input-text-v1\0");hash.update(text.as_bytes());
    format!("{:x}",hash.finalize())
}
fn intent(v: &Value) -> Value {
    json!({"ticketId":v["ticketId"],"runtimeId":v["runtimeId"],"runtimeGeneration":v["runtimeGeneration"],
        "sessionId":v["sessionId"],"sdkSessionId":v["sdkSessionId"],"projectId":v["projectId"],"runId":v["runId"],
        "laneId":v["laneId"],"requestedMode":v["requestedMode"],"origin":v["origin"],"contentSha256":v["contentSha256"]})
}
fn durable_facts(v: &Value) -> Value {
    json!({"owner":v["owner"],"address":v["address"],"ticketId":v["ticketId"],"mode":v["mode"],"origin":v["origin"],
        "text":v["text"],"contentSha256":v["contentSha256"],"messageId":v["messageId"],"claimId":v["claimId"],
        "dispatchOutcome":v["dispatchOutcome"],"insertionSequence":v["insertionSequence"],"claimedTurn":v["claimedTurn"],
        "admitted":v["admitted"],"acceptedSequence":v["acceptedSequence"],"endedSequence":v["endedSequence"],
        "closeItem":v["closeItem"],"progress":v["progress"]})
}
async fn wait_input<F>(actions:&DshHostActions,db:&Mutex<Database>,c:&InputCapture,predicate:F)->Result<(Value,Value),String>
where F:Fn(&Value,&Value)->bool {
    timeout(Duration::from_secs(20),async {
        loop {
            let view=input_view(actions,c,true)?;let record=input_record(db,c)?;
            if predicate(&view,&record){return Ok((view,record));}
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    }).await.map_err(|_|"Actual input facts did not reach their bounded state".to_string())?
}
async fn wait_request(actions:&DshHostActions,c:&InputCapture,id:&str)->Result<(),String>{
    timeout(Duration::from_secs(15),async{
        loop{
            let saved=actions.goal_request(&c.session,Some(PROJECT_ID),id)?;
            require(saved.runtime_id==c.runtime&&saved.runtime_generation==c.generation&&saved.run_id.as_deref()==Some(c.run.as_str()),
                "Goal control changed its exact captured owner")?;
            if saved.status=="succeeded"{return Ok(());}
            require(!matches!(saved.status.as_str(),"failed"|"unconfirmed"|"expired"),"Actual goal control failed")?;
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    }).await.map_err(|_|"Actual goal control did not commit within its bound".to_string())?
}
async fn wait_released(actions:&DshHostActions,c:&InputCapture)->Result<(),String>{
    timeout(Duration::from_secs(20),async{
        loop{
            let saved=actions.goal_snapshot(&c.session,Some(PROJECT_ID))?;
            if saved.run.is_none(){
                require(!saved.stale&&!saved.reconcile_required&&saved.goal.as_ref().is_some_and(|g|g.phase=="complete"&&g.activation=="disarmed"),
                    "Released goal lacks its confirmed terminal mirror")?;
                return Ok(());
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    }).await.map_err(|_|"Real source/sender/work joins did not release the owner".to_string())?
}

#[derive(Clone,Copy,PartialEq,Eq)]
enum InputPhase{Seed,Ready,FirstGoal,AwaitInput,AfterRead,AfterInspect,AfterComplete,Finished}
struct InputProviderState{
    phase:InputPhase,case:InputCase,text:String,held:bool,original_ended:bool,requests:usize,
    first_human_request:Option<usize>,read_callback:Option<Value>,
}
struct InputProvider{
    base_url:String,state:Arc<Mutex<InputProviderState>>,gate:Arc<Semaphore>,
    shutdown:Option<oneshot::Sender<()>>,task:Option<JoinHandle<Result<(),String>>>,
}
impl InputProvider{
    async fn start(case:InputCase,text:String)->Result<Self,String>{
        let listener=TcpListener::bind((std::net::Ipv4Addr::LOCALHOST,0)).await.map_err(|_|"Cannot bind owned input loopback provider")?;
        let address=listener.local_addr().map_err(|_|"Cannot inspect input listener")?;
        let state=Arc::new(Mutex::new(InputProviderState{phase:InputPhase::Seed,case,text,held:false,original_ended:false,
            requests:0,first_human_request:None,read_callback:None}));
        let captured=state.clone();let gate=Arc::new(Semaphore::new(0));let held_gate=gate.clone();
        let(shutdown,mut stopped)=oneshot::channel();
        let task=tokio::spawn(async move{
            loop{
                let(stream,peer)=tokio::select!{
                    _=&mut stopped=>return Ok(()),
                    accepted=listener.accept()=>accepted.map_err(|_|"Input provider accept failed")?,
                };
                require(peer.ip().is_loopback(),"Input provider received non-loopback peer")?;
                // Cancellation covers the held request, not just listener.accept.
                tokio::select!{
                    _=&mut stopped=>return Ok(()),
                    served=timeout(Duration::from_secs(30),serve_input_request(stream,&captured,&held_gate))=>{
                        served.map_err(|_|"Input request exceeded thirty seconds")??;
                    }
                }
            }
        });
        Ok(Self{base_url:format!("http://{address}/v1"),state,gate,shutdown:Some(shutdown),task:Some(task)})
    }
    fn begin_goal(&self)->Result<(),String>{
        let mut s=self.state.lock().map_err(|_|"Input provider lock failed")?;
        require(s.phase==InputPhase::Ready&&s.requests==1,"Real seed turn did not finish before goal creation")?;
        s.phase=InputPhase::FirstGoal;Ok(())
    }
    async fn wait_held(&self)->Result<(),String>{
        timeout(Duration::from_secs(10),async{
            loop{
                if self.state.lock().map_err(|_|"Input provider lock failed")?.held{return Ok(());}
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        }).await.map_err(|_|"Actual first automatic request was not held".to_string())?
    }
    fn release(&self){self.gate.add_permits(1);}
    fn count(&self)->Result<usize,String>{self.state.lock().map(|s|s.requests).map_err(|_|"Input provider lock failed".into())}
    fn finished(&self)->Result<(),String>{
        let s=self.state.lock().map_err(|_|"Input provider lock failed")?;
        let expected=if s.case.close_pending{2}else if s.case.mode=="followup"{7}else{6};
        require(s.phase==InputPhase::Finished&&s.requests==expected,"Actual request sequence was incomplete, retried or redispatched")?;
        require(if s.case.close_pending{s.first_human_request.is_none()&&s.read_callback.is_none()}
            else{s.first_human_request.is_some()&&s.read_callback.is_some()},"Model observed wrong accepted/withdrawn input state")
    }
    async fn stop(mut self)->Result<(),String>{
        if let Some(shutdown)=self.shutdown.take(){let _=shutdown.send(());}
        let Some(mut task)=self.task.take()else{return Ok(());};
        match timeout(Duration::from_secs(3),&mut task).await{
            Ok(result)=>result.map_err(|_|"Input provider task failed")?,
            Err(_)=>{task.abort();let _=task.await;Err("Input provider exceeded cleanup bound".into())}
        }
    }
}
impl Drop for InputProvider{fn drop(&mut self){if let Some(task)=self.task.take(){task.abort();}}}
fn tool_reply(body:&Value,call:&str)->Result<Value,String>{
    let message=body["messages"].as_array().and_then(|messages|messages.iter().rev()
        .find(|m|m["role"]=="tool"&&m["tool_call_id"]==call)).ok_or("Actual model request omitted its production callback")?;
    serde_json::from_str(&text_content(&message["content"])).map_err(|_|"Production input callback was not JSON".into())
}
fn input_tool(call:&str,tool:&str,args:Value)->(Value,&'static str){
    (json!({"role":"assistant","tool_calls":[{"index":0,"id":call,"type":"function","function":{"name":tool,"arguments":args.to_string()}}]}),"tool_calls")
}
fn input_text(text:&str)->(Value,&'static str){(json!({"role":"assistant","content":text}),"stop")}
fn input_script(body:&Value,s:&mut InputProviderState)->Result<(Value,&'static str,bool),String>{
    require(s.requests<12,"Input provider exceeded twelve requests")?;s.requests+=1;
    let human=body["messages"].as_array().is_some_and(|messages|messages.iter()
        .any(|m|m["role"]=="user"&&text_content(&m["content"]).contains(&s.text)));
    let mut hold=false;
    let reply=match s.phase{
        InputPhase::Seed=>{
            require(!human&&body["messages"].as_array().is_some_and(|messages|messages.iter()
                .any(|m|m["role"]=="user"&&text_content(&m["content"]).contains(SEED_TEXT))),"Provider did not receive real seed prompt")?;
            s.phase=InputPhase::Ready;input_text(SEED_ANSWER)
        }
        InputPhase::FirstGoal=>{
            require(!human,"Input existed before native submit")?;s.held=true;hold=true;
            if s.case.close_pending{s.phase=InputPhase::Finished;input_text(ORIGINAL_ANSWER)}
            else{s.phase=InputPhase::AwaitInput;input_tool(INITIAL_INSPECT,"get_goal",json!({}))}
        }
        InputPhase::AwaitInput=>{
            let observed=tool_reply(body,INITIAL_INSPECT)?;
            require(observed["goal"]["phase"]=="active","Real initial inspection did not observe active goal")?;
            if !human{
                require(s.case.mode=="followup"&&!s.original_ended,"Next-step input missed actual next model boundary")?;
                s.original_ended=true;input_text(ORIGINAL_ANSWER)
            }else{
                require((s.case.mode=="followup")==s.original_ended,"Requested followup/next-step behavior changed its real boundary")?;
                s.first_human_request=Some(s.requests);s.phase=InputPhase::AfterRead;
                input_tool(READ_CALL,"friday_action",json!({"tool":"fs.read","argumentsJson":json!({"path":INPUT_FILE}).to_string()}))
            }
        }
        InputPhase::AfterRead=>{
            require(human,"Accepted input disappeared from real model history")?;
            let observed=tool_reply(body,READ_CALL)?;
            require(observed["result"]["tool_name"]=="fs.read"&&observed["result"]["allowed"]==true
                &&observed["result"]["output"]["content"]==FILE_TEXT,"Actual AgentCore read did not return owned content")?;
            s.read_callback=Some(observed);s.phase=InputPhase::AfterInspect;input_tool(FINAL_INSPECT,"get_goal",json!({}))
        }
        InputPhase::AfterInspect=>{
            let observed=tool_reply(body,FINAL_INSPECT)?;
            let id=observed["goal"]["id"].as_str().filter(|id|!id.is_empty()).ok_or("Real goal ID absent")?;
            let revision=observed["goal"]["revision"].as_u64().filter(|n|*n>0).ok_or("Real goal revision absent")?;
            require(observed["goal"]["phase"]=="active","Input lost active goal before completion")?;
            s.phase=InputPhase::AfterComplete;input_tool(COMPLETE_CALL,"update_goal",json!({"goal_id":id,"revision":revision,"action":"complete"}))
        }
        InputPhase::AfterComplete=>{
            require(tool_reply(body,COMPLETE_CALL)?["goal"]["phase"]=="complete","Real complete callback was not terminal")?;
            s.phase=InputPhase::Finished;input_text(INPUT_ANSWER)
        }
        _=>return Err("Model repeated a finished turn or requested an unarmed phase".into()),
    };
    Ok((reply.0,reply.1,hold))
}
async fn serve_input_request(mut stream:TcpStream,captured:&Mutex<InputProviderState>,gate:&Semaphore)->Result<(),String>{
    let mut bytes=Vec::new();let mut buffer=[0_u8;4096];
    let header_end=loop{
        if let Some(end)=bytes.windows(4).position(|part|part==b"\r\n\r\n"){
            require(end<=HEADER_LIMIT,"Input headers exceeded bound")?;break end+4;
        }
        require(bytes.len()<=HEADER_LIMIT,"Input headers exceeded bound")?;
        let count=stream.read(&mut buffer).await.map_err(|_|"Cannot read input headers")?;
        require(count>0,"Input ended before headers")?;bytes.extend_from_slice(&buffer[..count]);
    };
    let headers=std::str::from_utf8(&bytes[..header_end]).map_err(|_|"Malformed input headers")?;
    let mut lines=headers.split("\r\n");
    require(lines.next()==Some("POST /v1/chat/completions HTTP/1.1"),"Unexpected input method/route")?;
    let mut length=None;let mut authorized=false;let mut auth_seen=false;
    for line in lines{
        let Some((name,val))=line.split_once(':')else{continue;};
        if name.eq_ignore_ascii_case("content-length"){
            require(length.is_none(),"Duplicate input Content-Length")?;
            length=Some(val.trim().parse::<usize>().map_err(|_|"Invalid input body length")?);
        }
        if name.eq_ignore_ascii_case("authorization"){
            require(!auth_seen,"Duplicate fixture Authorization")?;auth_seen=true;
            authorized=val.trim()==format!("Bearer {PLACEHOLDER}");
        }
        require(!name.eq_ignore_ascii_case("transfer-encoding"),"Input fixture requires bounded Content-Length")?;
    }
    require(authorized,"Isolated loopback placeholder was not used")?;
    let length=length.filter(|n|*n>0&&*n<=512*1024).ok_or("Input body exceeded bound")?;
    while bytes.len()<header_end+length{
        let remaining=(header_end+length-bytes.len()).min(buffer.len());
        let count=stream.read(&mut buffer[..remaining]).await.map_err(|_|"Cannot read input body")?;
        require(count>0,"Input body ended early")?;bytes.extend_from_slice(&buffer[..count]);
    }
    let body:Value=serde_json::from_slice(&bytes[header_end..header_end+length]).map_err(|_|"Input body was not JSON")?;
    require(body["model"]==HOST_MODEL&&body["stream"]==true,"Pinned input model/stream identity changed")?;
    check_plugin_schema(&body)?;
    for name in ["get_goal","update_goal"]{
        require(body["tools"].as_array().is_some_and(|tools|tools.iter().any(|t|t["function"]["name"]==name)),
            "Production goal tools were not advertised")?;
    }
    let(delta,finish,hold)={let mut s=captured.lock().map_err(|_|"Input provider lock failed")?;input_script(&body,&mut s)?};
    if hold{gate.acquire().await.map_err(|_|"Owned input gate closed")?.forget();}
    let mut response=String::new();
    for choice in [json!({"index":0,"delta":delta,"finish_reason":null}),json!({"index":0,"delta":{},"finish_reason":finish})]{
        let chunk=json!({"id":"synthetic-occupied-input","object":"chat.completion.chunk","created":1,"model":HOST_MODEL,"choices":[choice]});
        response.push_str(&format!("data: {chunk}\n\n"));
    }
    response.push_str("data: [DONE]\n\n");
    let header=format!("HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-cache\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",response.len());
    stream.write_all(header.as_bytes()).await.map_err(|_|"Cannot write input response headers")?;
    stream.write_all(response.as_bytes()).await.map_err(|_|"Cannot write input response body")?;
    stream.shutdown().await.map_err(|_|"Cannot close input response".into())
}

struct CompletedInputCase{capture:InputCapture,record:Value,message:String,requests:usize}
async fn exercise_input_case(executable:&Path,fixture:&OwnedFixture,provider:&InputProvider,
    manager:&DshManager,actions:&DshHostActions,agent:&AgentCore,case:InputCase,text:String)->Result<CompletedInputCase,String>{
    let profile=ProviderProfile{request_headers: Vec::new(),
        id:"offline-goal-input".into(),name:"Isolated occupied input fixture".into(),
        base_url:provider.base_url.clone(),model:HOST_MODEL.into(),light_model:HOST_MODEL.into(),
        api_mode:"chat".into(),has_key:false,fallback:false};
    agent.glm.lock().map_err(|_|"Cannot isolate input credentials")?.isolated_credentials=true;
    let mut fleet=crate::providers::models::get_default_models_fleet();
    require(!fleet.is_empty(),"Input fixture model fleet empty")?;
    let mut model=fleet.remove(0);model.id=profile.id.clone();model.provider=format!("profile:{}",profile.id);
    model.name=profile.model.clone();model.base_url=profile.base_url.clone();model.api_key=None;
    agent.router.lock().map_err(|_|"Cannot isolate input model router")?.models=vec![model];
    let binding=DshProviderBinding::prepare_keyless_for_test(&profile,&fixture.home)?;
    let fingerprint=binding.identity.fingerprint()?;
    let session=format!("friday-input-{}",uuid::Uuid::now_v7());let sdk=format!("sdk-input-{}",uuid::Uuid::now_v7());
    {
        let db=agent.db.lock().map_err(|_|"Input fixture DB lock failed")?;
        db.save_setting("desktop_settings_v2",&json!({"profiles":[profile.clone()]}).to_string()).map_err(|e|e.to_string())?;
        db.workspace_save("project",&json!({"id":PROJECT_ID,"name":"Owned input project","rootPath":fixture.workspace.to_string_lossy()})).map_err(|e|e.to_string())?;
        db.create_dsh_session(DshSessionRecord{
            runtime_config: None,id:session.clone(),sdk_session_id:sdk.clone(),project_id:Some(PROJECT_ID.into()),
            root:Some(fixture.workspace.to_string_lossy().into_owned()),profile:UPSTREAM_PROFILE.into(),provider:profile.id.clone(),
            model:profile.model.clone(),provider_fingerprint:Some(fingerprint),name:"Actual pinned occupied input".into(),
            status:DshSessionStatus::Created,created_at:0,updated_at:0,revision:0}).map_err(|e|e.to_string())?;
    }
    std::fs::write(fixture.workspace.join(INPUT_FILE),FILE_TEXT).map_err(|_|"Cannot seed owned read file")?;
    let status=manager.start(DshStartParams{runtime_path:executable.to_string_lossy().into_owned(),profile:UPSTREAM_PROFILE.into(),
        dsh_home:Some(fixture.home.to_string_lossy().into_owned()),cwd:fixture.workspace.to_string_lossy().into_owned(),
        provider:PROVIDER_ROUTE.into(),model:HOST_MODEL.into(),approval_requests:true},binding).await?;
    require(status.running&&status.initialized,"Actual input runtime did not initialize")?;
    let runtime=status.runtime_id.ok_or("Input runtime has no native ID")?;
    let mut exact_plugin=false;
    walk_owned(&fixture.home,|path|{
        if path.extension().is_some_and(|ext|ext=="mjs"){
            exact_plugin|=std::fs::read(path).map_err(|_|"Cannot inspect staged input plugin")?.as_slice()==include_bytes!("dsh_host_plugin.mjs");
        }Ok(())
    })?;
    require(exact_plugin,"Fixture did not stage exact embedded production host plugin")?;
    let directory=fixture.workspace.to_string_lossy();
    let seed=manager.prompt_in_directory(&runtime,sdk.clone(),&directory,SEED_TEXT.into()).await?;
    owned_prompt_turn(manager,&runtime,&sdk,&seed)?;
    wait_stage(manager,&runtime,&sdk,&directory).await?;
    completed_prompt_turn(manager,&runtime,&sdk,&seed,SEED_ANSWER,&[])?;
    provider.begin_goal()?;
    let create_id=uuid::Uuid::now_v7().to_string();
    let created=actions.goal_submit(&runtime,&session,Some(PROJECT_ID),&create_id,
        DshGoalOperation::Create{objective:"Carry out only the isolated fixture's pending human work, then complete.".into(),max_goal_rounds:Some(4)})?;
    let c=InputCapture{runtime,generation:created.runtime_generation,session,sdk,
        run:created.run_id.ok_or("Native create did not reserve exclusive run")?,ticket:uuid::Uuid::now_v7().to_string(),
        mode:case.mode,voice:case.voice,text};
    provider.wait_held().await?;wait_request(actions,&c,&create_id).await?;
    let snapshot=actions.goal_snapshot(&c.session,Some(PROJECT_ID))?;
    let original=snapshot.run.ok_or("Automatic request has no real occupied run")?;
    require(original.id==c.run&&original.state=="active"&&original.admission_id.is_some(),"Automatic request lacks actual native admission")?;
    let original_turn=original.turn.ok_or("Original goal turn absent")?;
    let original_step=original.step.ok_or("Original goal step absent")?;
    let submitted=as_value(actions.goal_input_submit(c.submit()?,c.voice)?)?;
    let duplicate=as_value(actions.goal_input_submit(c.submit()?,c.voice)?)?;
    let origin=if c.voice{json!({"kind":"voice","utteranceId":c.ticket})}else{json!({"kind":"desktop"})};
    require(intent(&submitted)==intent(&duplicate)&&submitted["ticketId"]==c.ticket&&submitted["origin"]==origin
        &&submitted["requestedMode"]==case.mode&&submitted["contentSha256"]==input_digest(&c.text)&&submitted.get("text").is_none(),
        "Duplicate submit changed native-stamped immutable intent or leaked opted-out text")?;
    let(queued,queued_record)=wait_input(actions,&agent.db,&c,|view,record|view["inserted"]==true&&record["dispatchOutcome"]=="returned").await?;
    let message=queued["messageId"].as_str().filter(|id|!id.is_empty()).ok_or("Real dispatch did not bind generated message")?.to_string();
    require(message!=c.ticket&&Some(message.as_str())!=seed["messageId"].as_str()&&queued["accepted"]==false
        &&queued["actualFrame"].is_null()&&queued_record["claimedTurn"].is_null()&&queued_record["admitted"].is_null()
        &&queued_record["claimId"].as_str().is_some_and(|id|!id.is_empty())
        &&queued_record["insertionSequence"].as_u64().is_some_and(|seq|seq>0),
        "Queued input lacks its independently generated/bound/inserted evidence before held frame advances")?;
    let redacted=as_value(actions.goal_input_list(c.list(false)?)?)?;
    require(redacted["tickets"].as_array().is_some_and(|items|items.len()==1)&&redacted["tickets"][0].get("text").is_none()
        &&intent(&redacted["tickets"][0])==intent(&submitted),"Native list duplicated ticket, changed owner or exposed excluded text")?;
    let completed_record;
    if case.close_pending{
        let goal=snapshot.goal.ok_or("Pending closure lost exact goal")?;
        let complete_id=uuid::Uuid::now_v7().to_string();
        actions.goal_submit(&c.runtime,&c.session,Some(PROJECT_ID),&complete_id,DshGoalOperation::Complete{goal_id:goal.id,revision:goal.revision})?;
        wait_request(actions,&c,&complete_id).await?;
        let(withdrawn,record)=wait_input(actions,&agent.db,&c,|view,record|view["senderClosed"]==true
            &&view["state"]=="retained_as_draft"&&record["closeItem"]["outcome"]=="removed").await?;
        require(withdrawn["accepted"]==false&&withdrawn["turnEnded"]==false&&withdrawn["progress"].is_null()
            &&withdrawn["text"]==c.text&&record["claimedTurn"].is_null()&&record["admitted"].is_null(),
            "Actually removed pending input was reported consumed or lost its draft")?;
        let mut late=c.clone();late.ticket=uuid::Uuid::now_v7().to_string();
        require(actions.goal_input_submit(late.submit()?,late.voice).is_err(),"Sealed exact run accepted fresh input")?;
        completed_record=record;provider.release();
    }else{
        provider.release();
        let(ended,record)=wait_input(actions,&agent.db,&c,|view,_|view["turnEnded"]==true&&view["senderClosed"]==true
            &&view["progress"]["segmentClosed"]==true).await?;
        let frame=&ended["actualFrame"];
        let turn=frame["turn"].as_u64().ok_or("Accepted input lacks actual claimed/admitted turn")?;
        let step=frame["step"].as_u64().ok_or("Accepted input lacks actual admitted step")?;
        require(if case.mode=="followup"{turn==original_turn+1&&step==1}else{turn==original_turn&&step==original_step+1},
            "Real pinned followup/steer/inject boundary differs from requested mode")?;
        let inserted=record["insertionSequence"].as_u64().ok_or("Insertion sequence absent")?;
        let accepted=record["acceptedSequence"].as_u64().ok_or("Accepted sequence absent")?;
        let ended_sequence=record["endedSequence"].as_u64().ok_or("Turn-end sequence absent")?;
        require(ended["state"]=="turn_ended"&&ended["accepted"]==true&&ended["uncertainty"]==json!({})
            &&ended["text"]==c.text&&record["claimedTurn"]==turn && &record["admitted"]==frame
            &&accepted>inserted&&ended_sequence>accepted,"Input display lacks actual insert/claim/admit/accept/end ordering")?;
        let history=actions.list(&c.session,Some(PROJECT_ID))?;
        require(history.len()==1,"Occupied input duplicated or attributed unrelated native action history")?;
        let action=&history[0];let result=action.result.as_ref().ok_or("Actual read has no native result")?;
        require(action.runtime_id==c.runtime&&action.session_id==c.session&&action.sdk_session_id==c.sdk
            &&action.call_id==READ_CALL&&action.tool=="fs.read"&&action.status=="completed"&&action.member_binding_id.is_none()
            &&result.allowed&&result.output["content"]==FILE_TEXT,"Causal read was not executed by exact real AgentCore owner")?;
        let progress=&ended["progress"];
        require(progress["association"]=="exact"&&progress["batchTicketIds"]==json!([c.ticket])
            &&progress["batchMessageIds"]==json!([message])&&progress["turn"]==turn&&progress["firstStep"]==step
            &&progress["responseText"]==INPUT_ANSWER&&progress["responseTruncated"]==false&&progress["unconfirmedReason"].is_null()
            &&progress["actionIds"]==json!([action.id])&&progress["calls"].as_array().is_some_and(|calls|calls.iter()
                .filter(|call|call["callId"]==READ_CALL&&call["sdkSessionId"]==c.sdk&&call["turn"]==turn&&call["step"]==step).count()==1),
            "Progress lacks exact native root/frame/call/action/response evidence")?;
        {
            let db=agent.db.lock().map_err(|_|"Input fixture DB lock failed")?;
            let native_run=db.request_run(&action.request_id).map_err(|e|e.to_string())?.ok_or("Read has no real request run")?;
            require(action.run_id.as_deref()==Some(native_run.id.as_str())&&native_run.status=="completed"
                &&native_run.thread_id==format!("harness-{}",c.session),"Read lost its native request/run receipt")?;
            let mapped:String=db.conn.query_row("SELECT run_id FROM dsh_goal_calls WHERE runtime_id=?1 AND runtime_generation=?2 AND sdk_session_id=?3 AND call_id=?4",
                rusqlite::params![c.runtime,c.generation,c.sdk,READ_CALL],|row|row.get(0)).map_err(|e|e.to_string())?;
            require(mapped==c.run,"Actual native action not mapped to exact occupied goal run")?;
            let raw:String=db.conn.query_row("SELECT record FROM dsh_goal_sources WHERE runtime_id=?1 AND runtime_generation=?2 AND sdk_session_id=?3",
                rusqlite::params![c.runtime,c.generation,c.sdk],|row|row.get(0)).map_err(|e|e.to_string())?;
            let ledger:Value=serde_json::from_str(&raw).map_err(|e|e.to_string())?;
            require(ledger["messages"][message.as_str()]["source"]==json!({"kind":"user"})
                &&ledger["messages"][message.as_str()]["accepted"]==true&&ledger["messages"][message.as_str()]["turn"]==turn
                &&ledger["messages"][message.as_str()]["sequence"]==accepted,"Independent stdout ledger does not corroborate human message/frame")?;
        }
        completed_record=record;
    }
    wait_released(actions,&c).await?;provider.finished()?;
    let final_view=input_view(actions,&c,true)?;
    let retry=as_value(actions.goal_input_submit(c.submit()?,c.voice)?)?;
    require(intent(&final_view)==intent(&submitted)&&intent(&retry)==intent(&submitted)&&retry["messageId"]==message
        &&completed_record["messageId"]==queued_record["messageId"]&&completed_record["claimId"]==queued_record["claimId"]
        &&completed_record["insertionSequence"]==queued_record["insertionSequence"],"Input binding changed or exact retry redispatched")?;
    let lane=input_lane(&agent.db,&c)?;
    require(lane["closeAcknowledged"]==true&&lane["closeId"].as_str().is_some_and(|id|!id.is_empty())
        &&lane["closeManifest"]["tickets"].as_array().is_some_and(|items|items.len()==1)
        &&lane["closeManifest"]["tickets"][0]["ticketId"]==c.ticket&&lane["closeManifest"]["tickets"][0]["messageId"]==message,
        "Sender closure lacks complete actual sealed lane manifest")?;
    let messages=saved_messages(&agent.db,&c.session)?;
    require(messages.iter().filter(|m|m.role==DshMessageRole::User&&m.sdk_message_id==message&&m.text==c.text&&!m.truncated).count()
        ==usize::from(!case.close_pending),"Public input message duplicated/changed or falsely accepted after withdrawal")?;
    require(messages.iter().filter(|m|m.role==DshMessageRole::Assistant&&m.text==INPUT_ANSWER).count()==usize::from(!case.close_pending),
        "Actual final response absent, duplicated or fabricated for removed input")?;
    {
        let db=agent.db.lock().map_err(|_|"Input fixture DB lock failed")?;
        let count:i64=db.conn.query_row("SELECT COUNT(*) FROM dsh_goal_inputs WHERE session_id=?1",rusqlite::params![c.session],|row|row.get(0)).map_err(|e|e.to_string())?;
        let owned=read_json(&db.conn,"SELECT record FROM dsh_goal_runs WHERE id=?1",&c.run)?;
        require(count==1&&owned["occupied"]==false&&owned["public"]["state"]=="released","Native run not released or duplicate input row created")?;
    }
    Ok(CompletedInputCase{capture:c,record:completed_record,message,requests:provider.count()?})
}
async fn run_input_case(executable:&Path,case:InputCase)->Result<(),String>{
    let mut fixture=OwnedFixture::create()?;let database_path=fixture.root.join("occupied-input.sqlite");
    let database=Arc::new(Mutex::new(Database::open(&database_path).map_err(|e|e.to_string())?));
    let epoch=crate::dsh_native_epoch::acceptance::prepare_fixture(&fixture.root,&database_path)?;
    fixture.retain_for_native_epoch=true;
    epoch.establish(&database.lock().map_err(|_|"Input native epoch DB lock failed")?.conn)?;
    // Owned fresh DB only; isolate the legacy constructor before credential lookup.
    database.lock().map_err(|_|"Input model isolation lock failed")?.conn.execute("DELETE FROM ai_models",[]).map_err(|e|e.to_string())?;
    let agent=Arc::new(AgentCore::new(database.clone(),GlmConfig::default()));
    let actions=Arc::new(DshHostActions::new(agent.clone())?);let manager=DshManager::with_host_actions(database.clone(),actions.clone());
    let text=format!("Read only {INPUT_FILE}. Unique occupied input {} {} {}.",case.mode,if case.voice{"voice"}else{"typed"},uuid::Uuid::now_v7());
    let provider=InputProvider::start(case,text.clone()).await?;
    let result=timeout(Duration::from_secs(90),Box::pin(exercise_input_case(executable,&fixture,&provider,&manager,&actions,&agent,case,text))).await
        .map_err(|_|"Pinned input acceptance exceeded ninety seconds".to_string()).and_then(|r|r);
    let status=manager.status().await;let before_cleanup=provider.count();
    // Attempt every owned join/secret scan before propagating an exercise failure.
    let stopped=manager.stop().await;let after_cleanup=provider.count();
    let provider_stopped=provider.stop().await;let secret_scan=no_persisted_placeholder(&fixture.home);
    let completed=result.map_err(|error|format!("{error}; requests: {before_cleanup:?}; runtime running: {}; diagnostics: {:?}; runtime cleanup: {:?}; provider cleanup: {:?}",
        status.running,status.diagnostics,stopped.as_ref().err(),provider_stopped.as_ref().err()))?;
    stopped?;provider_stopped?;secret_scan?;
    require(after_cleanup?==completed.requests,"Cleanup replayed accepted or removed occupied input")?;
    let joined_status=manager.status().await;
    require(!joined_status.running&&!joined_status.initialized&&joined_status.runtime_id.is_none(),"Exact runtime/host did not stop and join")?;
    let joined=input_lane(&database,&completed.capture)?;
    require(joined["runtimeJoinProof"].as_str().is_some_and(|id|!id.is_empty()),"Actual generation join omitted internal input barrier")?;
    let after=input_record(&database,&completed.capture)?;
    require(durable_facts(&after)==durable_facts(&completed.record),"Actual join rewrote input evidence")?;
    let hydrated=input_view(&actions,&completed.capture,true)?;
    let retry=as_value(actions.goal_input_submit(completed.capture.submit()?,completed.capture.voice)?)?;
    require(hydrated["senderClosed"]==true&&hydrated["messageId"]==completed.message&&retry["messageId"]==completed.message
        &&intent(&retry)==intent(&hydrated),"Stopped-generation get/duplicate hydration lost input or redispatched")?;
    drop(manager);drop(actions);drop(agent);drop(database);
    // Reopen actual SQLite only; no app/model seeding or manufactured source facts.
    let reopened=rusqlite::Connection::open(&database_path).map_err(|e|e.to_string())?;
    let saved=read_json(&reopened,"SELECT record FROM dsh_goal_inputs WHERE ticket_id=?1",&completed.capture.ticket)?;
    let saved_lane=read_json(&reopened,"SELECT record FROM dsh_goal_input_lanes WHERE run_id=?1",&completed.capture.run)?;
    require(durable_facts(&saved)==durable_facts(&after)&&saved_lane==joined,"Fresh reopen lost dispatch/frame/closure/join evidence")?;
    eprintln!("pinned occupied input: mode={}; origin={}; pending-close={}; requests={}; real native actions={}; actual records reopened",
        case.mode,if case.voice{"voice"}else{"desktop"},case.close_pending,completed.requests,usize::from(!case.close_pending));
    Ok(())
}
macro_rules! pinned_input_case{
    ($name:ident,$mode:literal,$voice:literal,$close:literal)=>{
        #[tokio::test(flavor="multi_thread",worker_threads=2)]
        #[ignore="source-only candidate: existing pinned SDK; isolated DB/home/workspace; loopback scripted model"]
        async fn $name(){
            let executable=pinned_executable().expect("Require existing exact pinned SDK/sidecar; never download");
            Box::pin(run_input_case(&executable,InputCase{mode:$mode,voice:$voice,close_pending:$close})).await
                .expect("Actual occupied input must preserve dispatch/source/progress/closure/join evidence");
        }
    };
}
pinned_input_case!(pinned_runtime_goal_input_typed_followup,"followup",false,false);
pinned_input_case!(pinned_runtime_goal_input_typed_steer,"steer",false,false);
pinned_input_case!(pinned_runtime_goal_input_typed_inject,"inject",false,false);
pinned_input_case!(pinned_runtime_goal_input_voice_followup,"followup",true,false);
pinned_input_case!(pinned_runtime_goal_input_voice_steer,"steer",true,false);
pinned_input_case!(pinned_runtime_goal_input_voice_inject,"inject",true,false);
pinned_input_case!(pinned_runtime_goal_input_pending_terminal_close,"followup",false,true);


// Separate actual production-plugin Stop reply/queue acceptance; source-only UNRUN.
#[path = "dsh_goal_input_stop_live_tests.rs"]
mod stop_input;
