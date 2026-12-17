//! Real local HTTP + WebView2 + native Red review; no provider or user database.
use super::*;
use crate::{
    agent::{runs::RequestContext, AgentCore},
    memory::db::Database,
    providers::glm::GlmConfig,
};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

async fn script(app: &AppHandle, label: &str, script: &str) -> Value {
    let (tx, rx) = tokio::sync::oneshot::channel();
    let tx = Arc::new(Mutex::new(Some(tx)));
    window(app, label)
        .unwrap()
        .eval_with_callback(script, move |raw| {
            if let Some(tx) = tx.lock().unwrap().take() {
                let _ = tx.send(raw);
            }
        })
        .unwrap();
    serde_json::from_str(
        &tokio::time::timeout(Duration::from_secs(5), rx)
            .await
            .unwrap()
            .unwrap(),
    )
    .unwrap()
}
async fn loaded(app: &AppHandle, label: &str, needle: &str) -> PageSnapshot {
    for _ in 0..100 {
        if let Ok(snapshot) = read(app, label).await {
            if snapshot.text.contains(needle) {
                return snapshot;
            }
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    panic!("Native page never contained {needle}")
}
fn args(snapshot: &PageSnapshot, control: &str, action: &str) -> Value {
    let element = snapshot
        .actions
        .iter()
        .find(|element| element.label == control)
        .unwrap();
    let mut args = json!({"label":snapshot.label,"snapshotId":snapshot.snapshot_id,"url":snapshot.url,"control":control,"node":element.node,"action":action});
    if element.frame != "main" {
        args["frame"] = json!(element.frame);
        args["frameUrl"] = json!(element.frame_url);
    }
    args
}
async fn stage(agent: &AgentCore, name: &str, args: Value) -> crate::agent::PendingPlan {
    let result = agent
        .execute_request(
            "Verify the authorized local browser fixture",
            "command",
            RequestContext {
                request_id: Some(uuid::Uuid::now_v7().to_string()),
                project_id: Some("browser-fixture".into()),
                tool_call: Some(json!({"name":name,"args":args})),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    let plan = result
        .pending_plan
        .expect("Browser mutation must be staged");
    assert_eq!(plan.tier, crate::tools::RiskTier::Red);
    assert!(
        agent.confirm_plan_explicit(&plan.id, false).await.is_err(),
        "Red action must reject implicit confirmation"
    );
    plan
}
async fn reviewed(agent: &AgentCore, name: &str, args: Value) -> Value {
    println!("Native fixture review {name}: {}", args);
    let plan = stage(agent, name, args).await;
    let (_, results) = agent.confirm_plan_explicit(&plan.id, true).await.unwrap();
    println!("Native fixture completed {name}: {}", results[0].output);
    assert_eq!(results.len(), 1);
    if name == "browser.download" {
        assert!(results[0].undoable);
        assert!(results[0].receipt_id.is_some());
    }
    results[0].output.clone()
}
async fn http_fixture() -> (u16, Arc<Mutex<Vec<String>>>, tokio::task::JoinHandle<()>) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let uploads = Arc::new(Mutex::new(Vec::new()));
    let captured = uploads.clone();
    let server = tokio::spawn(async move {
        loop {
            let Ok((mut socket, _)) = listener.accept().await else {
                break;
            };
            let captured = captured.clone();
            tokio::spawn(async move {
                let mut input = vec![];
                let mut buffer = [0u8; 4096];
                loop {
                    let count = socket.read(&mut buffer).await.unwrap_or(0);
                    if count == 0 {
                        return;
                    }
                    input.extend_from_slice(&buffer[..count]);
                    if input.windows(4).any(|part| part == b"\r\n\r\n") {
                        break;
                    }
                    if input.len() > 10000 {
                        return;
                    }
                }
                let header = String::from_utf8_lossy(&input).to_string();
                let target = header.split_whitespace().nth(1).unwrap_or("/").to_string();
                if target == "/late" {
                    tokio::time::sleep(Duration::from_secs(35)).await;
                }
                if target == "/redirect" {
                    let _=socket.write_all(b"HTTP/1.1 302 Found\r\nLocation: /download\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await;
                    return;
                }
                if target == "/stream-oversized" {
                    let _=socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\nContent-Disposition: attachment; filename=large.bin\r\nConnection: close\r\n\r\n").await;
                    let bytes = vec![b'a'; 65536];
                    for _ in 0..258 {
                        if socket.write_all(&bytes).await.is_err() {
                            break;
                        }
                    }
                    return;
                }
                if target == "/upload" {
                    let end = input
                        .windows(4)
                        .position(|part| part == b"\r\n\r\n")
                        .unwrap()
                        + 4;
                    let length = header
                        .lines()
                        .find_map(|line| {
                            line.to_ascii_lowercase()
                                .strip_prefix("content-length:")
                                .and_then(|length| length.trim().parse::<usize>().ok())
                        })
                        .unwrap_or(0);
                    while input.len() < end + length {
                        let count = socket.read(&mut buffer).await.unwrap_or(0);
                        if count == 0 {
                            break;
                        }
                        input.extend_from_slice(&buffer[..count]);
                    }
                    captured
                        .lock()
                        .unwrap()
                        .push(String::from_utf8_lossy(&input[end..]).to_string());
                    let body = "received abc";
                    let _=socket.write_all(format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",body.len()).as_bytes()).await;
                    return;
                }
                let page = format!(
                    r#"<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width"><title>Native browser fixture</title></head><body><h1>Local browser fixture</h1><label>Main name<input value="Old"></label><label>Attachment<input id="upload" type="file" onchange="this.files[0].text().then(text=>document.querySelector('#selection').textContent='Selected '+text)"></label><p id="selection"></p><button onclick="fetch('/upload',{{method:'POST',body:document.querySelector('#upload').files[0]}}).then(result=>result.text()).then(text=>document.querySelector('#result').textContent=text)">Submit fixture</button><p id="result"></p><button onclick="window.open('http://127.0.0.1:{port}/popup','_blank')">Open popup</button><a download href="/download">Download fixture</a><iframe title="Same origin form" src="/frame"></iframe><iframe title="Other origin form" src="http://localhost:{port}/frame"></iframe></body></html>"#
                );
                let (body, content_type) = match target.as_str() {
                    "/frame" => (
                        "<label>Frame name<input value='Frame old'></label>".into(),
                        "text/html",
                    ),
                    "/popup" => (
                        "<title>Popup fixture</title><h1>Reviewed popup fixture</h1>".into(),
                        "text/html",
                    ),
                    "/download" => ("abc".into(), "application/octet-stream"),
                    "/oversized" | "/truncated" | "/slow" | "/timeout" | "/stalled" => {
                        ("abc".into(), "application/octet-stream")
                    }
                    _ => (page, "text/html"),
                };
                if target == "/download"
                    && !header
                        .to_ascii_lowercase()
                        .contains("cookie: fixture=present")
                {
                    let _=socket.write_all(b"HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await;
                    return;
                }
                let length = if target == "/oversized" {
                    16777217
                } else if target == "/truncated" {
                    100
                } else if ["/slow", "/timeout", "/stalled"].contains(&target.as_str()) {
                    1000
                } else {
                    body.len()
                };
                let disposition = if content_type == "application/octet-stream" {
                    "Content-Disposition: attachment; filename=fixture.bin\r\n"
                } else {
                    ""
                };
                let _=socket.write_all(format!("HTTP/1.1 200 OK\r\nContent-Type: {content_type}\r\nContent-Length: {length}\r\n{disposition}Set-Cookie: fixture=present; Path=/; SameSite=Lax\r\nConnection: close\r\n\r\n").as_bytes()).await;
                if target == "/stalled" {
                    let _ = socket.write_all(b"a").await;
                    tokio::time::sleep(Duration::from_secs(35)).await;
                } else if target == "/slow" || target == "/timeout" {
                    for _ in 0..1000 {
                        if socket.write_all(b"a").await.is_err() {
                            break;
                        }
                        tokio::time::sleep(Duration::from_millis(100)).await;
                    }
                } else {
                    let _ = socket.write_all(body.as_bytes()).await;
                }
            });
        }
    });
    (port, uploads, server)
}

#[test]
#[ignore = "Runs real visible WebView2 against authorized loopback fixtures; no microphone/provider/user records"]
fn browser_live_native_workflow() {
    let mut context = tauri::generate_context!();
    context.config_mut().app.windows.clear();
    context.config_mut().identifier =
        format!("com.friday.browser-fixture-{}", uuid::Uuid::now_v7());
    let app = tauri::Builder::default()
        .any_thread()
        .manage(BrowserSessions::default())
        .invoke_handler(|invoke| {
            invoke
                .resolver
                .reject("Isolated browser windows cannot invoke FRIDAY commands");
            true
        })
        .build(context)
        .unwrap();
    let handle = app.handle().clone();
    let result = Arc::new(Mutex::new(None));
    let worker_result = result.clone();
    let worker=std::thread::Builder::new().name("browser-workflow-fixture".into()).stack_size(8*1024*1024).spawn(move||{
        let outcome=std::panic::catch_unwind(std::panic::AssertUnwindSafe(||tokio::runtime::Runtime::new().unwrap().block_on(Box::pin(async{
            let (port,uploads,server)=http_fixture().await;let origin=format!("http://127.0.0.1:{port}");
            let db=Arc::new(Mutex::new(Database::open_in_memory().unwrap()));
            db.lock().unwrap().workspace_save("project",&json!({"id":"browser-fixture","name":"Local browser fixture"})).unwrap();
            let agent=Arc::new(AgentCore::new(db,GlmConfig::default()));*agent.app.lock().unwrap()=Some(handle.clone());
            let label=open(&handle,&origin).unwrap();let mut snapshot=loaded(&handle,&label,"Local browser fixture").await;
            for _ in 0..100 {if snapshot.actions.iter().any(|element|element.label=="Frame name")&&snapshot.frames.iter().any(|frame|frame["status"]=="cross-origin"){break;}tokio::time::sleep(Duration::from_millis(50)).await;snapshot=read(&handle,&label).await.unwrap();}
            assert!(snapshot.frames.iter().any(|frame|frame["status"]=="readable"));assert!(snapshot.frames.iter().any(|frame|frame["status"]=="cross-origin"),"{:?}",snapshot.frames);
            let mut framed=args(&snapshot,"Frame name","fill");framed["value"]=json!("Native frame value");reviewed(&agent,"browser.interact",framed.clone()).await;
            assert_eq!(script(&handle,&label,"document.querySelector('iframe').contentDocument.querySelector('input').value").await,"Native frame value");
            snapshot=read(&handle,&label).await.unwrap();let stale=args(&snapshot,"Frame name","fill");script(&handle,&label,"document.querySelector('iframe').src='/frame?reloaded'; true").await;tokio::time::sleep(Duration::from_millis(200)).await;
            let plan=stage(&agent,"browser.interact",stale).await;assert!(agent.confirm_plan_explicit(&plan.id,true).await.unwrap_err().contains("frame changed"),"Reloaded frame must fail");
            snapshot=read(&handle,&label).await.unwrap();let mut upload=args(&snapshot,"Attachment","upload");let metadata=json!({"name":"résumé.txt","size":3,"type":"text/plain","lastModified":1,"sha256":sha256(b"abc").unwrap()});
            let preview=UploadPreview{token:uuid::Uuid::now_v7().to_string(),files:vec![metadata.clone()]};
            let preview=if std::env::var_os("FRIDAY_BROWSER_PICKER_SMOKE").is_some(){
                let path=std::path::Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap().join("scratch/browser-workflows-2026-11-11/picker-fixture.txt");std::fs::write(&path,b"abc").unwrap();println!("SELECT ONLY THIS FIXTURE FILE: {}",path.display());
                let selected=choose_browser_upload(handle.clone(),label.clone(),snapshot.snapshot_id.clone(),upload["node"].as_u64().unwrap() as usize,Some("browser-fixture".into())).await.unwrap().unwrap();assert_eq!(selected.files[0]["name"],"picker-fixture.txt");assert_eq!(selected.files[0]["sha256"],sha256(b"abc").unwrap());selected
            }else{
                handle.state::<BrowserSessions>().0.lock().unwrap().get_mut(&label).unwrap().upload=Some(UploadReservation{preview:preview.clone(),files:vec![UploadFile{metadata,bytes:b"abc".to_vec()}],expires:Instant::now()+Duration::from_secs(60),snapshot_id:snapshot.snapshot_id.clone(),node:upload["node"].as_u64().unwrap() as usize,project_id:Some("browser-fixture".into())});preview
            };
            upload["uploadToken"]=json!(preview.token);upload["files"]=json!(preview.files);let receipt=reviewed(&agent,"browser.interact",upload).await;assert_eq!(receipt["action"],"upload");
            snapshot=loaded(&handle,&label,"Selected abc").await;reviewed(&agent,"browser.interact",args(&snapshot,"Submit fixture","click")).await;loaded(&handle,&label,"received abc").await;assert_eq!(uploads.lock().unwrap().as_slice(),["abc"]);
            snapshot=read(&handle,&label).await.unwrap();reviewed(&agent,"browser.interact",args(&snapshot,"Open popup","click")).await;tokio::time::sleep(Duration::from_millis(150)).await;snapshot=read(&handle,&label).await.unwrap();assert!(snapshot.activity.iter().any(|event|event["kind"]=="popup"&&event["status"]=="blocked"));assert_eq!(list(&handle).unwrap().len(),1);
            let mut popup=args(&snapshot,"Open popup","click");popup["popupUrl"]=json!(format!("{origin}/popup"));let receipt=reviewed(&agent,"browser.interact",popup).await;assert_eq!(receipt["popupEvidence"]["status"],"opened");
            let child=list(&handle).unwrap().into_iter().find(|window|window["label"]!=label).unwrap();loaded(&handle,child["label"].as_str().unwrap(),"Reviewed popup fixture").await;
            script(&handle,child["label"].as_str().unwrap(),"window.__TAURI_INTERNALS__.invoke('open_browser_session',{url:'http://127.0.0.1/'}).then(()=>document.body.dataset.ipc='allowed').catch(()=>document.body.dataset.ipc='denied'); true").await;tokio::time::sleep(Duration::from_millis(150)).await;assert_eq!(script(&handle,child["label"].as_str().unwrap(),"document.body.dataset.ipc").await,"denied");
            snapshot=read(&handle,&label).await.unwrap();reviewed(&agent,"browser.interact",args(&snapshot,"Download fixture","click")).await;tokio::time::sleep(Duration::from_millis(150)).await;snapshot=read(&handle,&label).await.unwrap();assert!(snapshot.activity.iter().any(|event|event["kind"]=="download"&&event["status"]=="blocked"));
            let download_args=|snapshot:&PageSnapshot,route:&str,name:&str|json!({"label":label,"snapshotId":snapshot.snapshot_id,"url":snapshot.url,"downloadUrl":format!("{origin}/{route}"),"filename":name});
            let receipt=reviewed(&agent,"browser.download",download_args(&snapshot,"download","verified.txt")).await;assert_eq!(receipt["status"],"verified");assert_eq!(receipt["size"],3);assert_eq!(receipt["projectId"],"browser-fixture");assert_eq!(receipt["sha256"],sha256(b"abc").unwrap());
            let path=std::path::Path::new(receipt["path"].as_str().unwrap());let inverse=receipt["receiptId"].as_str().unwrap();agent.db.lock().unwrap().undo_receipt(Some(inverse)).unwrap();assert!(!path.exists());assert!(agent.db.lock().unwrap().undo_receipt(Some(inverse)).is_err());downloads::cleanup(path);
            for route in ["oversized","stream-oversized","truncated","redirect"] {snapshot=read(&handle,&label).await.unwrap();let plan=stage(&agent,"browser.download",download_args(&snapshot,route,&format!("{route}.bin"))).await;assert!(tokio::time::timeout(Duration::from_secs(35),agent.confirm_plan_explicit(&plan.id,true)).await.unwrap().is_err(),"{route} must fail");assert!(agent.db.lock().unwrap().valid_inverse(plan.run_id.as_deref().unwrap()).unwrap().is_none());}
            // Reproduce a callback consuming the grant before COM registration
            // fails. The monitor must resolve this orphaned request at its bound.
            snapshot=read(&handle,&label).await.unwrap();let plan=stage(&agent,"browser.download",download_args(&snapshot,"late","callback-failed.bin")).await;
            let plan_id=plan.id.clone();let active_agent=agent.clone();let active=tokio::spawn(async move{active_agent.confirm_plan_explicit(&plan_id,true).await});
            let mut consumed=false;for _ in 0..100 {consumed=handle.state::<BrowserSessions>().0.lock().unwrap().get_mut(&label).unwrap().download.take().is_some();if consumed{break;}tokio::time::sleep(Duration::from_millis(10)).await;}assert!(consumed,"Fixture must consume the pending grant before its response");
            assert!(tokio::time::timeout(Duration::from_secs(35),active).await.expect("A callback failure must not leave the request waiting forever").unwrap().is_err());
            assert!(agent.db.lock().unwrap().valid_inverse(plan.run_id.as_deref().unwrap()).unwrap().is_none());
            window(&handle,&label).unwrap().navigate(reqwest::Url::parse(&origin).unwrap()).unwrap();loaded(&handle,&label,"Local browser fixture").await;
            snapshot=read(&handle,&label).await.unwrap();let plan=stage(&agent,"browser.download",download_args(&snapshot,"stalled","timed-out.bin")).await;
            assert!(tokio::time::timeout(Duration::from_secs(35),agent.confirm_plan_explicit(&plan.id,true)).await.expect("A stalled transfer must finish at the deadline").is_err());
            snapshot=read(&handle,&label).await.unwrap();let plan=stage(&agent,"browser.download",download_args(&snapshot,"stalled","cancelled.bin")).await;let plan_id=plan.id.clone();let active_agent=agent.clone();let active=tokio::spawn(async move{active_agent.confirm_plan_explicit(&plan_id,true).await});tokio::time::sleep(Duration::from_millis(400)).await;agent.cancel_run(plan.run_id.as_deref().unwrap()).unwrap();assert!(active.await.unwrap().is_err());
            tokio::time::sleep(Duration::from_millis(500)).await;
            let folder=handle.path().app_local_data_dir().unwrap().join("browser-downloads");if folder.exists(){for entry in std::fs::read_dir(&folder).unwrap(){let entry=entry.unwrap();assert_eq!(std::fs::read_dir(entry.path()).unwrap().count(),0,"Failed or cancelled bytes must be removed");}}
            let evidence=std::path::Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap().join("scratch/browser-workflows-2026-11-11");std::fs::create_dir_all(&evidence).unwrap();std::fs::write(evidence.join("native-report.json"),serde_json::to_vec_pretty(&json!({"passed":true,"checks":["Red review rejects implicit confirm","same-origin frame input","cross-origin evidence","frame reload rejection","native file assignment","real POST readback","unsolicited popup denial","reviewed popup and IPC isolation","unsolicited download denial","authenticated download size/hash/project receipt and undo","declared/streamed oversized and truncated failure","redirect rejection","callback failure deadline","stalled transfer timeout","cancelled partial cleanup"]})).unwrap()).unwrap();
            for item in list(&handle).unwrap(){let _=window(&handle,item["label"].as_str().unwrap()).unwrap().close();}server.abort();
        }))));
        *worker_result.lock().unwrap()=Some(outcome.is_ok());handle.exit(0);
    }).unwrap();
    app.run_return(|_, event| {
        if let tauri::RunEvent::ExitRequested {
            api, code: None, ..
        } = event
        {
            api.prevent_exit();
        }
    });
    worker.join().unwrap();
    assert_eq!(*result.lock().unwrap(), Some(true));
}
