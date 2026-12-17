//! Opt-in, real-engine acceptance; never acquires or installs resources.
//!
//! Set FRIDAY_OFFICE_ENGINE_LIVE=1 and FRIDAY_OFFICE_ENGINE_CACHE to an existing
//! cache populated by the production archive-pinned provisioner. Run this one
//! ignored test serially. Evidence is retained under the repository's
//! scratch/harness-office-engine-2026-12-02/<unique-run>/ directory.
//!
//! This exercises the real engine, publication, receipt, durable settlement and
//! native undo seams. Its isolated AgentCore has app=None: AppHandle registration,
//! the supervised UI command adapter, visual review and user interaction are NOT
//! accepted by this test. Its authority is an immutable test binding checked
//! against the saved project, not a live SDK-session authority implementation.

use crate::agent::{
    runs::{RequestContext, RunContext, StagedAction},
    AgentCore,
};
use crate::dsh_office::{
    self, OfficeArtifact, OfficeAuthority, OfficeBinding, OfficeOperation, OfficeOwner,
    OfficePublication, OfficeTrustedInventory, PreparedOfficeRequest, OFFICE_IDENTITY,
};
use crate::dsh_office_resources::{trusted_inventory, OfficeResourceControl};
use crate::memory::{db::Database, runs::RunStatus};
use crate::providers::glm::GlmConfig;
use crate::settings::ProviderProfile;
use crate::tools::{RiskTier, ToolExecutionResult};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::fs::{self, File, OpenOptions};
use std::io::{Cursor, Read, Write};
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use windows::Win32::{
    Foundation::{HANDLE, WAIT_OBJECT_0, WAIT_TIMEOUT},
    System::Threading::{
        OpenProcess, WaitForSingleObject, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE,
    },
};

const MAX_FILE: usize = 16 * 1024 * 1024;
const PROJECT_ID: &str = "office-real-engine-project";
const PROFILE_ID: &str = "office-real-engine-isolated-provider";
const STALE_B1: f64 = -777.0;
const STALE_B2: f64 = -888.0;
const EXPECTED_B1: f64 = (19.0 + 23.0) * 3.0;
const EXPECTED_B2: f64 = EXPECTED_B1 / 2.0;

fn require(condition: bool, message: &str) -> Result<(), String> {
    if condition {
        Ok(())
    } else {
        Err(message.into())
    }
}

fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn write_new(path: &Path, bytes: &[u8]) -> Result<(), String> {
    require(
        bytes.len() <= MAX_FILE,
        "Acceptance artifact exceeds 16 MiB.",
    )?;
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
        .map_err(|error| format!("Cannot reserve acceptance artifact: {error}"))?;
    file.write_all(bytes).map_err(|error| error.to_string())?;
    file.sync_all().map_err(|error| error.to_string())
}

fn read_bounded(path: &Path) -> Result<Vec<u8>, String> {
    let file = File::open(path).map_err(|error| error.to_string())?;
    require(
        file.metadata().map_err(|error| error.to_string())?.len() <= MAX_FILE as u64,
        "Acceptance read exceeds 16 MiB.",
    )?;
    let mut bytes = Vec::new();
    file.take(MAX_FILE as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| error.to_string())?;
    require(
        bytes.len() <= MAX_FILE,
        "Acceptance file grew past its bound.",
    )?;
    Ok(bytes)
}

struct Evidence {
    root: PathBuf,
    document: Value,
}

impl Evidence {
    fn new(cache: &Path) -> Result<Self, String> {
        let repository = Path::new(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .ok_or("Cargo manifest has no repository parent.")?;
        let base = repository.join("scratch/harness-office-engine-2026-12-02");
        fs::create_dir_all(&base).map_err(|error| error.to_string())?;
        let root = base.join(uuid::Uuid::now_v7().to_string());
        fs::create_dir(&root).map_err(|error| error.to_string())?;
        let root = root.canonicalize().map_err(|error| error.to_string())?;
        let evidence = Self {
            root,
            document: json!({
                "schema": "friday-office-real-engine-acceptance-v1",
                "status": "running",
                "resourceCache": cache,
                "resourceIdentity": OFFICE_IDENTITY,
                "networkRequestedByTest": false,
                "downloadsOrInstalls": false,
                "appHandleOrUiAccepted": false,
                "authority": "immutable isolated fixture binding checked against saved project",
                "cases": []
            }),
        };
        evidence.save()?;
        Ok(evidence)
    }

    fn save(&self) -> Result<(), String> {
        let bytes = serde_json::to_vec_pretty(&self.document).map_err(|error| error.to_string())?;
        require(
            bytes.len() <= 256 * 1024,
            "Acceptance evidence exceeds 256 KiB.",
        )?;
        fs::write(self.root.join("evidence.json"), bytes).map_err(|error| error.to_string())
    }

    fn record(&mut self, value: Value) -> Result<(), String> {
        self.document["cases"]
            .as_array_mut()
            .ok_or("Acceptance evidence case list changed type.")?
            .push(value);
        self.save()
    }
}

struct FixtureAuthority {
    context: Arc<RunContext>,
    expected: OfficeOwner,
}

impl OfficeAuthority for FixtureAuthority {
    fn check(&self, owner: &OfficeOwner) -> Result<(), String> {
        self.context.check()?;
        require(owner == &self.expected, "Acceptance Office owner changed.")?;
        let db = self.context.db.lock().map_err(|error| error.to_string())?;
        let saved = crate::agent::runs::saved_project_root(&db, owner.project_id.as_deref())?
            .canonicalize()
            .map_err(|error| error.to_string())?;
        drop(db);
        self.context.check()?;
        require(
            saved == owner.root,
            "Acceptance saved project root changed.",
        )
    }
}

struct Fixture {
    root: PathBuf,
    work: PathBuf,
    staging: PathBuf,
    source: PathBuf,
    destination: PathBuf,
    source_hash: String,
    before: Option<Vec<u8>>,
    _agent: AgentCore,
    context: Arc<RunContext>,
    action: StagedAction,
    authority: Arc<FixtureAuthority>,
    binding: OfficeBinding,
    operation: OfficeOperation,
}

impl Fixture {
    async fn new(
        evidence: &Evidence,
        name: &str,
        source_name: &str,
        source_bytes: &[u8],
        operation: OfficeOperation,
        before: Option<&[u8]>,
    ) -> Result<Self, String> {
        let root = evidence.root.join(name);
        fs::create_dir(&root).map_err(|error| error.to_string())?;
        let work = root.join("work");
        let staging = root.join("private");
        fs::create_dir(&work).map_err(|error| error.to_string())?;
        fs::create_dir(&staging).map_err(|error| error.to_string())?;
        fs::create_dir(root.join("artifacts")).map_err(|error| error.to_string())?;
        let work = work.canonicalize().map_err(|error| error.to_string())?;
        let staging = staging.canonicalize().map_err(|error| error.to_string())?;
        let source = work.join(source_name);
        write_new(&source, source_bytes)?;
        let (tool, extension) = match &operation {
            OfficeOperation::Convert { format, .. } => ("office.convert", format.as_str()),
            OfficeOperation::Recalculate { format } => ("office.recalculate", format.as_str()),
            OfficeOperation::Render { .. } => ("office.render", "png"),
        };
        let destination = work.join(format!("reviewed.{extension}"));
        if let Some(before) = before {
            write_new(&destination, before)?;
        }
        let agent = AgentCore::new(
            Arc::new(Mutex::new(
                Database::open_in_memory().map_err(|error| error.to_string())?,
            )),
            GlmConfig::default(),
        );
        agent
            .glm
            .lock()
            .map_err(|error| error.to_string())?
            .isolated_credentials = true;
        let profile = ProviderProfile {
            request_headers: Vec::new(),
            id: PROFILE_ID.into(),
            name: "Isolated real Office acceptance; no model request".into(),
            base_url: "http://127.0.0.1:1/v1".into(),
            model: "unused-native-office-acceptance".into(),
            light_model: "unused-native-office-acceptance".into(),
            api_mode: "chat".into(),
            has_key: false,
            fallback: false,
        };
        let mut model = crate::providers::models::get_default_models_fleet()
            .into_iter()
            .next()
            .ok_or("No existing provider model fixture is available.")?;
        model.id = profile.id.clone();
        model.provider = format!("profile:{}", profile.id);
        model.name = profile.model.clone();
        model.base_url = profile.base_url.clone();
        model.api_key = None;
        agent
            .router
            .lock()
            .map_err(|error| error.to_string())?
            .models = vec![model];
        {
            let db = agent.db.lock().map_err(|error| error.to_string())?;
            db.save_setting(
                "desktop_settings_v2",
                &json!({"profiles":[profile]}).to_string(),
            )
            .map_err(|error| error.to_string())?;
            db.workspace_save(
                "project",
                &json!({"id":PROJECT_ID,"name":"Real Office engine acceptance","rootPath":work}),
            )
            .map_err(|error| error.to_string())?;
        }
        // Existing native fs.write staging supplies a real RunContext without a
        // fabricated struct, model call, AppHandle, or visible file mutation.
        let never_written = work.join("never-written.txt");
        let turn = agent
            .execute_request(
                "Stage the isolated Office engine acceptance run",
                "command",
                RequestContext {
                    request_id: Some(uuid::Uuid::now_v7().to_string()),
                    thread_id: Some(format!("office-real-engine-{name}")),
                    project_id: Some(PROJECT_ID.into()),
                    expected_project_root: Some(work.to_string_lossy().into_owned()),
                    provider_profile_id: Some(PROFILE_ID.into()),
                    tool_call: Some(json!({"name":"fs.write","args":{
                        "path":never_written,"content":"review only; never execute"
                    }})),
                    ..Default::default()
                },
            )
            .await?;
        require(
            turn.pending_plan.is_some(),
            "Native staging did not stop at review.",
        )?;
        require(
            !never_written.exists(),
            "Native staging unexpectedly wrote its fixture.",
        )?;
        let run_id = turn
            .run_id
            .as_deref()
            .ok_or("Native staging returned no run ID.")?;
        // Retire only the unrelated scaffold's Amber preview. Otherwise its
        // eight-second expiry cancels this context during real engine work.
        // Consuming this exact saved plan executes nothing and is not Office
        // approval; reviewed Office publication remains a later fixture step.
        let scaffold_plan = turn
            .pending_plan
            .as_ref()
            .ok_or("Native staging returned no scaffold plan.")?;
        {
            let db = agent.db.lock().map_err(|error| error.to_string())?;
            let (saved_run, saved_plan) = db
                .approval_plan(&scaffold_plan.id)
                .map_err(|error| error.to_string())?
                .ok_or("Native scaffold approval was not saved.")?;
            require(
                saved_run == run_id,
                "Scaffold approval changed run ownership.",
            )?;
            db.consume_approval(&scaffold_plan.id, &saved_plan, true)
                .map_err(|error| error.to_string())?;
            let status: String = db
                .conn
                .query_row("SELECT status FROM runs WHERE id=?1", [run_id], |row| {
                    row.get(0)
                })
                .map_err(|error| error.to_string())?;
            require(
                status == "awaiting_confirmation",
                "Scaffold consumption changed run status.",
            )?;
        }
        require(
            !never_written.exists(),
            "Scaffold consumption executed its suggested write.",
        )?;
        let context = agent
            .runs
            .lock()
            .map_err(|error| error.to_string())?
            .get(run_id)
            .cloned()
            .ok_or("Native staging did not retain its RunContext.")?;
        require(
            context.app.is_none(),
            "Acceptance fixture unexpectedly has an AppHandle.",
        )?;
        let mut action = context
            .staged
            .lock()
            .map_err(|error| error.to_string())?
            .first()
            .cloned()
            .ok_or("Native staging returned no action.")?;
        action.definition.name = tool.into();
        action.definition.tier = RiskTier::Red;
        action.args = json!({"source":source,"destination":destination});
        match &operation {
            OfficeOperation::Convert { format, sheet } => {
                action.args["format"] = json!(format);
                if let Some(sheet) = sheet {
                    action.args["sheet"] = json!(sheet);
                }
            }
            OfficeOperation::Recalculate { format } => action.args["format"] = json!(format),
            OfficeOperation::Render {
                pages,
                sheet,
                range,
                dpi,
            } => {
                for (key, value) in [
                    ("pages", json!(pages)),
                    ("sheet", json!(sheet)),
                    ("range", json!(range)),
                    ("dpi", json!(dpi)),
                ] {
                    if !value.is_null() {
                        action.args[key] = value;
                    }
                }
            }
        }
        context.db.lock().map_err(|error| error.to_string())?.conn.execute(
            "UPDATE run_actions SET tool_name=?1,args=?2,tier='Red',status='queued' WHERE id=?3",
            rusqlite::params![action.definition.name, action.args.to_string(), action.id],
        ).map_err(|error| error.to_string())?;
        let binding = OfficeBinding {
            root: work.clone(),
            runtime_id: "real-office-acceptance-runtime".into(),
            runtime_generation: "real-office-acceptance-generation".into(),
            session_id: format!("real-office-acceptance-{name}"),
            sdk_session_id: format!("real-office-acceptance-sdk-{name}"),
            project_id: context.run.project_id.clone(),
            provider_profile_id: PROFILE_ID.into(),
            provider_fingerprint: digest(b"isolated unused provider; no model credentials"),
        };
        let expected = OfficeOwner {
            run_id: context.run.id.clone(),
            request_id: context.run.request_id.clone(),
            thread_id: context.run.thread_id.clone(),
            project_id: binding.project_id.clone(),
            root: work.clone(),
            runtime_id: binding.runtime_id.clone(),
            runtime_generation: binding.runtime_generation.clone(),
            session_id: binding.session_id.clone(),
            sdk_session_id: binding.sdk_session_id.clone(),
            provider_profile_id: binding.provider_profile_id.clone(),
            provider_fingerprint: binding.provider_fingerprint.clone(),
        };
        let authority = Arc::new(FixtureAuthority {
            context: context.clone(),
            expected,
        });
        Ok(Self {
            root,
            work,
            staging,
            source,
            destination,
            source_hash: digest(source_bytes),
            before: before.map(<[u8]>::to_vec),
            _agent: agent,
            context,
            action,
            authority,
            binding,
            operation,
        })
    }

    fn prepare(&self) -> Result<PreparedOfficeRequest, String> {
        PreparedOfficeRequest::capture(
            self.context.clone(),
            self.authority.clone(),
            self.binding.clone(),
            &self.source,
            &self.staging,
            self.operation.clone(),
        )
    }

    fn check_source(&self) -> Result<(), String> {
        require(
            digest(&read_bounded(&self.source)?) == self.source_hash,
            "Office source bytes changed.",
        )
    }

    fn receipt_count(&self) -> Result<u32, String> {
        self.context
            .db
            .lock()
            .map_err(|error| error.to_string())?
            .conn
            .query_row("SELECT COUNT(*) FROM inverse_receipts", [], |row| {
                row.get(0)
            })
            .map_err(|error| error.to_string())
    }

    fn assert_private_empty(&self) -> Result<(), String> {
        require(
            fs::read_dir(&self.staging)
                .map_err(|error| error.to_string())?
                .next()
                .is_none(),
            "Office private stage survived settled artifact disposal.",
        )
    }

    fn publish_settle_undo(
        &self,
        artifact: OfficeArtifact,
        output: &[u8],
    ) -> Result<Value, String> {
        require(
            self.receipt_count()? == 0,
            "Engine execution created a publication receipt.",
        )?;
        let publication = OfficePublication::capture(artifact, &self.action, &self.destination)?;
        require(
            publication.read_preview()? == output,
            "Reviewed bytes differ from real engine output.",
        )?;
        // Review retains an exclusive destination handle. Verify its preimage
        // through that lease instead of trying to reopen the protected path.
        publication.check_fresh()?;
        require(
            publication.preview()["preimage"]
                == json!({
                    "exists": self.before.is_some(),
                    "bytes": self.before.as_ref().map(Vec::len),
                    "sha256": self.before.as_ref().map(|before| digest(before)),
                }),
            "Reviewed destination preimage differs from the fixture.",
        )?;
        {
            let db = self.context.db.lock().map_err(|error| error.to_string())?;
            db.run_event(
                &self.context.run.id,
                None,
                RunStatus::Running,
                json!({"message":"Explicit isolated acceptance approval of exact reviewed bytes"}),
            )
            .map_err(|error| error.to_string())?;
            db.action_status(&self.action.id, "running", None)
                .map_err(|error| error.to_string())?;
        }
        let published = publication.publish(
            &self.action.id,
            &self.action.definition.name,
            &self.action.args,
        )?;
        let receipt = published.receipt_id.clone();
        let result = published.settle(|published| {
            let result = ToolExecutionResult {
                receipt_id: Some(published.receipt_id.clone()),
                undoable: true,
                tool_name: self.action.definition.name.clone(),
                output: published.output.clone(),
                duration_ms: 0,
                tier: RiskTier::Red,
                allowed: true,
                args: self.action.args.clone(),
            };
            crate::dsh_office_settlement::settle(
                &self.context,
                &self.action.id,
                &self.action.definition.name,
                &self.action.args,
                &result,
            )?;
            Ok(result)
        })?;
        require(
            read_bounded(&self.destination)? == output,
            "Published output read-back differs.",
        )?;
        require(
            result.output["output"]["sha256"] == digest(output),
            "Published hash differs.",
        )?;
        let (action_status, receipt_status, outcome): (String, String, String) = {
            let db = self.context.db.lock().map_err(|error| error.to_string())?;
            db.conn.query_row(
                "SELECT a.status,r.status,a.outcome FROM run_actions a JOIN inverse_receipts r ON r.id=?1 WHERE a.id=?2",
                rusqlite::params![receipt, self.action.id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            ).map_err(|error| error.to_string())?
        };
        require(
            action_status == "completed" && receipt_status == "valid",
            "Publication did not durably settle.",
        )?;
        let outcome: Value = serde_json::from_str(&outcome).map_err(|error| error.to_string())?;
        require(
            outcome["receiptId"] == receipt,
            "Settled outcome lost its receipt.",
        )?;
        require(
            outcome["output"]["sha256"] == digest(output),
            "Settled outcome lost its output hash.",
        )?;
        {
            let db = self.context.db.lock().map_err(|error| error.to_string())?;
            db.undo_receipt(Some(&receipt))?;
            require(
                db.undo_receipt(Some(&receipt)).is_err(),
                "The same Office inverse was reusable.",
            )?;
        }
        match &self.before {
            Some(before) => require(
                read_bounded(&self.destination)? == *before,
                "Undo did not restore exact preimage.",
            )?,
            None => require(
                !self.destination.exists(),
                "Undo did not remove its newly published output.",
            )?,
        }
        self.check_source()?;
        self.assert_private_empty()?;
        Ok(json!({
            "publication": result.output, "receiptId": receipt,
            "actionStatusBeforeUndo": action_status, "receiptStatusBeforeUndo": receipt_status,
            "durableOutcome": outcome, "undoVerified": true, "secondUndoRejected": true,
            "restoredPreimageSha256": self.before.as_ref().map(|bytes| digest(bytes)),
            "sourceUnchanged": true, "privateStageRemoved": true,
            "uiApprovalSimulatedByNativeJournalTransition": true
        }))
    }
}

fn zip_fixture(entries: &[(&str, String)]) -> Result<Vec<u8>, String> {
    let mut writer = zip::ZipWriter::new(Cursor::new(Vec::new()));
    let options =
        zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    for (name, contents) in entries {
        writer
            .start_file(*name, options)
            .map_err(|error| error.to_string())?;
        writer
            .write_all(contents.as_bytes())
            .map_err(|error| error.to_string())?;
    }
    let bytes = writer
        .finish()
        .map_err(|error| error.to_string())?
        .into_inner();
    require(
        bytes.len() <= MAX_FILE,
        "Generated Office fixture exceeds 16 MiB.",
    )?;
    Ok(bytes)
}

fn docx_fixture(pages: usize) -> Result<Vec<u8>, String> {
    require(
        (1..=400).contains(&pages),
        "DOCX fixture page bound exceeded.",
    )?;
    let mut paragraphs = String::new();
    for page in 0..pages {
        if page > 0 {
            paragraphs.push_str("<w:p><w:r><w:br w:type=\"page\"/></w:r></w:p>");
        }
        paragraphs.push_str(&format!("<w:p><w:r><w:t>FRIDAY real Office engine acceptance. Page {}. Saved source content must remain unchanged.</w:t></w:r></w:p>", page + 1));
        if pages > 1 {
            for line in 0..12 {
                paragraphs.push_str(&format!("<w:p><w:r><w:t>Cancellation fixture paragraph {line}. This is bounded local acceptance content with no linked assets or external relationships.</w:t></w:r></w:p>"));
            }
        }
    }
    zip_fixture(&[
        ("[Content_Types].xml", r#"<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>"#.into()),
        ("_rels/.rels", r#"<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>"#.into()),
        ("word/document.xml", format!(r#"<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>{paragraphs}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>"#)),
    ])
}

fn xlsx_fixture() -> Result<Vec<u8>, String> {
    zip_fixture(&[
        ("[Content_Types].xml", r#"<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>"#.into()),
        ("_rels/.rels", r#"<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>"#.into()),
        ("xl/workbook.xml", r#"<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Inputs" sheetId="1" r:id="rId1"/></sheets><calcPr calcId="0" fullCalcOnLoad="1" forceFullCalc="1"/></workbook>"#.into()),
        ("xl/_rels/workbook.xml.rels", r#"<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>"#.into()),
        ("xl/worksheets/sheet1.xml", format!(r#"<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:B2"/><sheetData><row r="1"><c r="A1"><v>19</v></c><c r="B1"><f>SUM(A1:A2)*3</f><v>{STALE_B1}</v></c></row><row r="2"><c r="A2"><v>23</v></c><c r="B2"><f>B1/2</f><v>{STALE_B2}</v></c></row></sheetData></worksheet>"#)),
    ])
}

fn worksheet_xml(bytes: &[u8]) -> Result<String, String> {
    let mut archive =
        zip::ZipArchive::new(Cursor::new(bytes)).map_err(|error| error.to_string())?;
    require(
        archive.len() <= 256,
        "Acceptance XLSX has too many entries.",
    )?;
    let entry = archive
        .by_name("xl/worksheets/sheet1.xml")
        .map_err(|error| error.to_string())?;
    require(
        entry.size() <= 1024 * 1024,
        "Acceptance worksheet XML exceeds 1 MiB.",
    )?;
    let mut text = String::new();
    entry
        .take(1024 * 1024 + 1)
        .read_to_string(&mut text)
        .map_err(|error| error.to_string())?;
    require(
        text.len() <= 1024 * 1024,
        "Acceptance worksheet XML grew past its bound.",
    )?;
    Ok(text)
}

// Narrow reader for the one-sheet fixture and the engine's saved worksheet.
// It requires exactly one matching cell and retains the formula requirement;
// it cannot accidentally accept the input constants as recalculated values.
fn formula_cache(xml: &str, address: &str) -> Result<f64, String> {
    let marker = format!("r=\"{address}\"");
    let mut values = Vec::new();
    for cell in xml.split("<c ").skip(1) {
        let header_end = cell.find('>').ok_or("Worksheet cell has no header end.")?;
        if !cell[..header_end]
            .split_whitespace()
            .any(|attribute| attribute == marker)
        {
            continue;
        }
        let body = cell[header_end + 1..]
            .split("</c>")
            .next()
            .ok_or("Worksheet cell has no end.")?;
        require(
            body.contains("<f>") || body.contains("<f "),
            "Recalculation erased the formula.",
        )?;
        let value = body
            .split_once("<v>")
            .and_then(|(_, tail)| tail.split_once("</v>"))
            .map(|(value, _)| value)
            .ok_or("Formula cell has no numeric cached result.")?
            .parse::<f64>()
            .map_err(|error| error.to_string())?;
        require(value.is_finite(), "Formula cache is not finite.")?;
        values.push(value);
    }
    require(values.len() == 1, "Formula cell is missing or repeated.")?;
    Ok(values[0])
}

fn assert_png(bytes: &[u8]) -> Result<(u32, u32), String> {
    require(
        bytes.len() >= 45 && bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
        "Renderer did not produce PNG bytes.",
    )?;
    require(
        &bytes[12..16] == b"IHDR" && bytes[8..12] == 13_u32.to_be_bytes(),
        "PNG has no bounded IHDR.",
    )?;
    let width = u32::from_be_bytes(
        bytes[16..20]
            .try_into()
            .map_err(|_| "PNG width is truncated.")?,
    );
    let height = u32::from_be_bytes(
        bytes[20..24]
            .try_into()
            .map_err(|_| "PNG height is truncated.")?,
    );
    require(
        width > 0
            && height > 0
            && width <= 4096
            && height <= 4096
            && u64::from(width) * u64::from(height) <= 8_388_608,
        "Rendered PNG exceeds production pixel bounds.",
    )?;
    let mut offset = 8_usize;
    let mut idat = false;
    let mut ended = false;
    for _ in 0..4096 {
        require(offset + 12 <= bytes.len(), "PNG chunk header is truncated.")?;
        let length = u32::from_be_bytes(
            bytes[offset..offset + 4]
                .try_into()
                .map_err(|_| "PNG chunk is truncated.")?,
        ) as usize;
        let end = offset
            .checked_add(12)
            .and_then(|value| value.checked_add(length))
            .ok_or("PNG chunk overflow.")?;
        require(end <= bytes.len(), "PNG chunk data is truncated.")?;
        let kind = &bytes[offset + 4..offset + 8];
        if kind == b"IDAT" && length > 0 {
            idat = true;
        }
        if kind == b"IEND" {
            require(
                length == 0 && end == bytes.len(),
                "PNG has invalid terminal bytes.",
            )?;
            ended = true;
            break;
        }
        offset = end;
    }
    require(idat && ended, "PNG has no complete bounded raster payload.")?;
    Ok((width, height))
}

async fn artifact_case(
    cache: &Path,
    inventory: &OfficeTrustedInventory,
    evidence: &mut Evidence,
    name: &str,
    source_name: &str,
    source: &[u8],
    operation: OfficeOperation,
    before: Option<&[u8]>,
) -> Result<Vec<u8>, String> {
    let fixture = Fixture::new(evidence, name, source_name, source, operation, before).await?;
    let started = Instant::now();
    let artifact =
        dsh_office::execute(fixture.prepare()?, cache.to_path_buf(), inventory.clone()).await?;
    let result = artifact.result().clone();
    require(
        result.files.len() == 1,
        "Acceptance selection did not return exactly one output.",
    )?;
    require(
        result.resource_identity == OFFICE_IDENTITY,
        "Engine resource identity differs.",
    )?;
    require(
        result.source_sha256 == fixture.source_hash,
        "Engine source hash differs.",
    )?;
    let output = artifact.read_output(0)?;
    require(
        !output.is_empty() && digest(&output) == result.files[0].sha256,
        "Engine output hash does not verify.",
    )?;
    let validation = match &fixture.operation {
        OfficeOperation::Convert { .. } => {
            require(
                output.starts_with(b"%PDF-") && output.windows(5).any(|part| part == b"%%EOF"),
                "DOCX conversion did not produce a complete PDF.",
            )?;
            require(
                result.files[0].media_type == "application/pdf",
                "PDF media type differs.",
            )?;
            json!({"pdfHeaderAndEofVerified":true})
        }
        OfficeOperation::Recalculate { .. } => {
            let original = worksheet_xml(source)?;
            require(
                formula_cache(&original, "B1")? == STALE_B1
                    && formula_cache(&original, "B2")? == STALE_B2,
                "Input workbook does not contain deliberately stale formula caches.",
            )?;
            let xml = worksheet_xml(&output)?;
            let actual_b1 = formula_cache(&xml, "B1")?;
            let actual_b2 = formula_cache(&xml, "B2")?;
            require(
                (actual_b1 - EXPECTED_B1).abs() < 1e-9 && (actual_b2 - EXPECTED_B2).abs() < 1e-9,
                "Real engine did not recalculate stale formula/dependency caches to 126 and 63.",
            )?;
            json!({"inputCaches":{"B1":STALE_B1,"B2":STALE_B2},
                "verifiedNumericResults":{"B1":actual_b1,"B2":actual_b2},"formulasRetained":true})
        }
        OfficeOperation::Render { .. } => {
            let (width, height) = assert_png(&output)?;
            require(
                result.files[0].media_type == "image/png" && result.files[0].page == Some(1),
                "Renderer returned the wrong selected page/media type.",
            )?;
            json!({"width":width,"height":height,"pixels":u64::from(width)*u64::from(height),
                "selectedPage":1,"maxPages":1,"maxDimension":4096,"maxPixels":8_388_608})
        }
    };
    fixture.check_source()?;
    let extension = fixture
        .destination
        .extension()
        .and_then(|value| value.to_str())
        .ok_or("Missing output extension.")?;
    let retained = fixture
        .root
        .join("artifacts")
        .join(format!("engine-output.{extension}"));
    write_new(&retained, &output)?;
    let publication = fixture.publish_settle_undo(artifact, &output)?;
    evidence.record(
        json!({"case":name,"elapsedMs":started.elapsed().as_millis(),
        "source":fixture.source,"sourceSha256":fixture.source_hash,
        "retainedOutput":retained,"outputSha256":digest(&output),"outputBytes":output.len(),
        "engineResult":result,"validation":validation,"nativePublicationAndUndo":publication}),
    )?;
    Ok(output)
}

struct ObservedProcess {
    pid: u32,
    handle: OwnedHandle,
}

impl ObservedProcess {
    fn capture(pid: u32) -> Result<Self, String> {
        let raw = unsafe {
            OpenProcess(
                PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SYNCHRONIZE,
                false,
                pid,
            )
        }
        .map_err(|error| format!("Cannot retain the started Office Node process: {error}"))?;
        let process = Self {
            pid,
            handle: unsafe { OwnedHandle::from_raw_handle(raw.0) },
        };
        require(
            process.running(),
            "Observed Office Node had already exited before cancellation.",
        )?;
        Ok(process)
    }

    fn running(&self) -> bool {
        unsafe { WaitForSingleObject(HANDLE(self.handle.as_raw_handle()), 0) == WAIT_TIMEOUT }
    }

    fn settled(&self) -> bool {
        unsafe { WaitForSingleObject(HANDLE(self.handle.as_raw_handle()), 0) == WAIT_OBJECT_0 }
    }
}

async fn cancellation_case(
    cache: &Path,
    inventory: &OfficeTrustedInventory,
    evidence: &mut Evidence,
) -> Result<(), String> {
    let source = docx_fixture(400)?;
    let fixture = Fixture::new(
        evidence,
        "started-process-cancellation",
        "cancel-source.docx",
        &source,
        OfficeOperation::Convert {
            format: "pdf".into(),
            sheet: None,
        },
        None,
    )
    .await?;
    let mut prepared = fixture.prepare()?;
    let cancel = prepared.cancellation_callback();
    let (sender, receiver) = tokio::sync::oneshot::channel();
    let sender = Mutex::new(Some(sender));
    prepared.set_process_started_observer(Arc::new(move |pid| {
        if let Ok(mut slot) = sender.lock() {
            if let Some(sender) = slot.take() {
                // Keep this synchronous observer quick. Retain identity before
                // waking the test; no sleep, process wait or cancellation here.
                let _ = sender.send(ObservedProcess::capture(pid));
            }
        }
    }));
    let started = Instant::now();
    let mut execution = Box::pin(dsh_office::execute(
        prepared,
        cache.to_path_buf(),
        inventory.clone(),
    ));
    let observation = tokio::select! {
        result = &mut execution => {
            return Err(match result {
                Ok(_) => "Office completed without the required real-process start observation.".into(),
                Err(error) => format!("Office failed before real-process observation: {error}"),
            });
        }
        observation = tokio::time::timeout(Duration::from_secs(60), receiver) => {
            observation.map_err(|_| "No Office process start was observed within 60 seconds.".to_string())
                .and_then(|result| result.map_err(|_| "Office process observer channel closed.".to_string()))
                .and_then(|result| result)
        }
    };
    let running_before_cancel = observation.as_ref().is_ok_and(ObservedProcess::running);
    cancel();
    // Always await the production execution to settlement, including observer
    // failure. A cancelled/dropped future is not evidence of process shutdown.
    let execution_result = execution.await;
    let observed = observation?;
    require(
        running_before_cancel,
        "Office Node was not running when cancellation was requested.",
    )?;
    let error = match execution_result {
        Ok(_) => return Err("Cancelled engine unexpectedly yielded an accepted artifact.".into()),
        Err(error) => error,
    };
    require(
        error.to_ascii_lowercase().contains("cancel"),
        "Engine settlement did not report cancellation.",
    )?;
    require(
        observed.settled(),
        "Started Node handle was not signalled after engine settlement.",
    )?;
    require(
        !fixture.destination.exists(),
        "Cancellation published a visible destination.",
    )?;
    require(
        fixture.receipt_count()? == 0,
        "Cancellation minted a publication inverse.",
    )?;
    fixture.check_source()?;
    fixture.assert_private_empty()?;
    let mut files = fs::read_dir(&fixture.work)
        .map_err(|error| error.to_string())?
        .map(|entry| entry.map(|entry| entry.file_name().to_string_lossy().into_owned()))
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())?;
    files.sort();
    require(
        files == vec!["cancel-source.docx"],
        "Cancelled engine left an unexpected project artifact.",
    )?;
    evidence.record(json!({"case":"started-process-cancellation","source":fixture.source,
        "sourceSha256":fixture.source_hash,"sourceBytes":source.len(),"elapsedMs":started.elapsed().as_millis(),
        "observedNodePid":observed.pid,"nodeRunningBeforeCancel":true,
        "gatePayloadReleasedBeforeObservation":true,"nativeEngineChildSeparatelyObserved":false,
        "productionExecutionAwaited":true,"nodeHandleSignalledAfterSettlement":true,
        "settlementError":error,"publishedDestinationExists":false,"inverseReceiptCount":0,
        "projectFiles":files,"sourceUnchanged":true,"privateStageRemoved":true}))
}

async fn acceptance(cache: &Path, evidence: &mut Evidence) -> Result<(), String> {
    let inventory_cache = cache.to_path_buf();
    let inventory = tokio::task::spawn_blocking(move || {
        trusted_inventory(&inventory_cache, &OfficeResourceControl::default())
    })
    .await
    .map_err(|error| error.to_string())??;
    require(
        inventory.resource_identity == OFFICE_IDENTITY && !inventory.files.is_empty(),
        "Pinned archive inventory is invalid.",
    )?;
    let inventory_evidence: Vec<Value> = inventory
        .files
        .iter()
        .map(|file| {
            json!({
                "path":file.relative_path,"bytes":file.bytes,"sha256":file.sha256
            })
        })
        .collect();
    let serialized = serde_json::to_vec(&inventory_evidence).map_err(|error| error.to_string())?;
    evidence.document["trustedInventory"] = json!({"origin":"whole immutable archives checked against embedded pins",
        "files":inventory.files.len(),"canonicalRecordSha256":digest(&serialized)});
    evidence.save()?;
    let document = docx_fixture(1)?;
    artifact_case(
        cache,
        &inventory,
        evidence,
        "docx-to-pdf",
        "source.docx",
        &document,
        OfficeOperation::Convert {
            format: "pdf".into(),
            sheet: None,
        },
        Some(b"\x00\xffexact prior destination bytes; undo must restore this preimage"),
    )
    .await?;
    artifact_case(
        cache,
        &inventory,
        evidence,
        "xlsx-recalculation",
        "stale-formulas.xlsx",
        &xlsx_fixture()?,
        OfficeOperation::Recalculate {
            format: "xlsx".into(),
        },
        None,
    )
    .await?;
    artifact_case(
        cache,
        &inventory,
        evidence,
        "bounded-png-render",
        "render-source.docx",
        &document,
        OfficeOperation::Render {
            pages: Some(vec![1]),
            sheet: None,
            range: None,
            dpi: Some(72),
        },
        None,
    )
    .await?;
    cancellation_case(cache, &inventory, evidence).await
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "requires explicit FRIDAY_OFFICE_ENGINE_LIVE=1 and an existing archive-pinned FRIDAY_OFFICE_ENGINE_CACHE; no downloads"]
async fn real_office_engine_acceptance() -> Result<(), String> {
    require(
        std::env::var("FRIDAY_OFFICE_ENGINE_LIVE").ok().as_deref() == Some("1"),
        "Set FRIDAY_OFFICE_ENGINE_LIVE=1 to authorize the real local Office engine acceptance run.",
    )?;
    let cache = PathBuf::from(std::env::var_os("FRIDAY_OFFICE_ENGINE_CACHE").ok_or(
        "Set FRIDAY_OFFICE_ENGINE_CACHE to an existing production-provisioned isolated cache root.",
    )?);
    require(
        cache.is_absolute() && cache.is_dir(),
        "Office acceptance cache must be an existing absolute directory.",
    )?;
    let cache = cache.canonicalize().map_err(|error| error.to_string())?;
    let mut evidence = Evidence::new(&cache)?;
    eprintln!("Real Office engine evidence: {}", evidence.root.display());
    let result = acceptance(&cache, &mut evidence).await;
    evidence.document["status"] = json!(if result.is_ok() { "passed" } else { "failed" });
    if let Err(error) = &result {
        evidence.document["error"] = json!(error);
    }
    evidence.save()?;
    result
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "requires explicit FRIDAY_OFFICE_ENGINE_LIVE=1 and existing archive-pinned cache; real render, no downloads"]
async fn real_office_invalid_manifest_cleanup() -> Result<(), String> {
    require(
        std::env::var("FRIDAY_OFFICE_ENGINE_LIVE").ok().as_deref() == Some("1"),
        "Set FRIDAY_OFFICE_ENGINE_LIVE=1 for real Office rejection acceptance.",
    )?;
    let cache = PathBuf::from(
        std::env::var_os("FRIDAY_OFFICE_ENGINE_CACHE")
            .ok_or("Set FRIDAY_OFFICE_ENGINE_CACHE to the existing verified fixture cache.")?,
    );
    require(
        cache.is_absolute() && cache.is_dir(),
        "Invalid fixture cache.",
    )?;
    let cache = cache.canonicalize().map_err(|error| error.to_string())?;
    let inventory_cache = cache.clone();
    let inventory = tokio::task::spawn_blocking(move || {
        trusted_inventory(&inventory_cache, &OfficeResourceControl::default())
    })
    .await
    .map_err(|error| error.to_string())??;
    let mut evidence = Evidence::new(&cache)?;
    evidence.document["schema"] = json!("friday-office-invalid-manifest-cleanup-v1");
    evidence.save()?;
    eprintln!(
        "Office invalid-manifest evidence: {}",
        evidence.root.display()
    );
    let result = async {
        let fixture = Fixture::new(
            &evidence,
            "invalid-saved-manifest",
            "source.docx",
            &docx_fixture(1)?,
            OfficeOperation::Render {
                pages: Some(vec![1]), sheet: None, range: None, dpi: Some(72),
            },
            None,
        ).await?;
        let observed = Arc::new(Mutex::new(false));
        let captured = observed.clone();
        let mut prepared = fixture.prepare()?;
        prepared.set_process_settled_observer(Arc::new(move |output| {
            let manifest = output.join("manifest.json");
            let saved: Value = serde_json::from_slice(&read_bounded(&manifest)?)
                .map_err(|error| error.to_string())?;
            require(saved["schemaVersion"] == 1, "Real engine did not save a valid manifest.")?;
            fs::write(manifest, b"invalid-saved-manifest\n")
                .map_err(|error| error.to_string())?;
            *captured.lock().map_err(|error| error.to_string())? = true;
            Ok(())
        }));
        let error = match dsh_office::execute(prepared, cache.clone(), inventory).await {
            Ok(artifact) => { drop(artifact); return Err("Invalid manifest was accepted.".into()); }
            Err(error) => error,
        };
        let hook_observed = *observed.lock().map_err(|error| error.to_string())?;
        let private_empty = fixture.assert_private_empty().is_ok();
        let receipts = fixture.receipt_count()?;
        fixture.check_source()?;
        evidence.record(json!({
            "case":"invalid-saved-manifest", "source":fixture.source,
            "sourceSha256":fixture.source_hash, "realRenderSettledBeforeMutation":hook_observed,
            "validationError":error, "privateStageRemoved":private_empty,
            "publishedDestinationExists":fixture.destination.exists(), "inverseReceiptCount":receipts,
            "sourceUnchanged":true, "appHandleOrUiAccepted":false
        }))?;
        require(hook_observed, "Rejection fixture did not reach post-process validation.")?;
        require(error == "Office's saved image manifest is invalid.", "Unexpected validation failure.")?;
        require(!fixture.destination.exists() && receipts == 0, "Rejected render was published.")?;
        require(private_empty, "Office private stage survived invalid-result rejection.")
    }.await;
    evidence.document["status"] = json!(if result.is_ok() { "passed" } else { "failed" });
    if let Err(error) = &result {
        evidence.document["error"] = json!(error);
    }
    evidence.save()?;
    result
}
