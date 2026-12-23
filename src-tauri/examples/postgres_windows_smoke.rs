//! Headless fixture worker. Input credentials arrive only on private stdin.
fn main() {
    if fairway_core::postgresql::explorer::worker_entrypoint() {
        return;
    }
    #[cfg(windows)]
    if let Err(stage) = run() {
        eprintln!("Windows PostgreSQL fixture failed: {stage}");
        std::process::exit(1);
    }
    #[cfg(not(windows))]
    {
        eprintln!("This fixture requires Windows x64");
        std::process::exit(1);
    }
}
#[cfg(any(windows, test))]
fn operation_failure(
    stage: &str,
    error: fairway_core::postgresql::explorer_contract::Error,
) -> String {
    // Report only fixed labels. The worker's message may contain server text.
    let reason = match error.message.as_str() {
        "Verified Windows PostgreSQL connection tools are unavailable. Use a matching Windows app build with its bundled runtime" => "bundled client verification",
        "Pinned PostgreSQL client unavailable" => "bundled client load",
        "Pinned PostgreSQL client API unavailable" => "bundled client API",
        "Private worker job unavailable" | "Private worker containment unavailable" => "worker containment",
        "Query worker unavailable" | "Windows system directory unavailable" => "worker launch",
        "Query worker ended without a verified outcome" => "worker exited without result",
        _ => "details withheld",
    };
    format!("{stage}: {:?} ({reason})", error.code)
}

#[cfg(any(windows, test))]
fn run() -> Result<(), String> {
    use fairway_core::{
        config::Layout,
        postgresql::{explorer::Explorer, explorer_contract::*, Managed},
    };
    use std::{
        io::Read,
        path::PathBuf,
        sync::Arc,
        time::{Duration, Instant},
    };
    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase", deny_unknown_fields)]
    struct Input {
        root: PathBuf,
        runtime: PathBuf,
        connection: Connect,
    }
    let mut bytes = Vec::new();
    std::io::stdin()
        .take(65537)
        .read_to_end(&mut bytes)
        .map_err(|_| "Could not read fixture input")?;
    if bytes.len() > 65536 {
        return Err("Fixture input too large".into());
    }
    let input = serde_json::from_slice::<Input>(&bytes);
    for b in &mut bytes {
        unsafe { std::ptr::write_volatile(b, 0) };
    }
    let input = input.map_err(|_| "Invalid fixture input")?;
    if !input.root.is_absolute() || !input.runtime.is_absolute() || input.root.exists() {
        return Err("Expected a fresh absolute fixture root and packaged runtime".into());
    }
    let (host, port, user) = match &input.connection.target {
        Target::External {
            host, port, user, ..
        } => (host.clone(), *port, user.clone()),
        _ => return Err("External fixture only".into()),
    };
    std::fs::create_dir(&input.root).map_err(|_| "Could not create fixture root")?;
    let layout = Layout {
        home: input.root.join("home"),
        data: input.root.join("data"),
        runtime: input.runtime,
        www: input.root.join("www"),
        bin: input.root.join("bin"),
    };
    std::fs::create_dir(&layout.home).map_err(|_| "Could not create fixture home")?;
    std::fs::create_dir(&layout.data).map_err(|_| "Could not create fixture data directory")?;
    let managed = Arc::new(Managed::new(Some(layout.clone())));
    let explorer = Arc::new(Explorer::default());
    let session = explorer
        .connect(input.connection)
        .map_err(|error| operation_failure("Descriptor open", error))?;
    let execute = |operation: Operation| {
        explorer.execute(
            &managed,
            Request {
                job_id: format!("{:032x}", rand::random::<u128>()),
                session_id: session.id.clone(),
                operation,
            },
        )
    };
    let query = |sql: &str, write: bool| Operation::Query {
        sql: sql.into(),
        parameters: vec![],
        mode: if write {
            QueryMode::ReadWrite
        } else {
            QueryMode::ReadOnly
        },
        confirmed: true,
    };
    let schemas =
        execute(Operation::Schemas).map_err(|error| operation_failure("Schema request", error))?;
    assert!(schemas
        .rows
        .iter()
        .any(|row| row.iter().any(|v| v.as_deref() == Some("public"))));
    assert!(execute(query("CREATE TABLE public.windows_fixture (id bigint PRIMARY KEY, payload text, note text, blank text)",false)).is_err());
    let create=execute(query("CREATE TABLE public.windows_fixture (id bigint PRIMARY KEY, payload text, note text, blank text)",true)).map_err(|error| operation_failure("Authorized create", error))?;
    assert_eq!(create.outcome, Outcome::Committed);
    execute(query(
        "INSERT INTO public.windows_fixture VALUES (9007199254740993, '日本', NULL, '')",
        true,
    ))
    .map_err(|error| operation_failure("Authorized insert", error))?;
    let relations = execute(Operation::Relations {
        schema: "public".into(),
    })
    .map_err(|_| "Relations failed")?;
    assert!(relations
        .rows
        .iter()
        .any(|row| row.iter().any(|v| v.as_deref() == Some("windows_fixture"))));
    let rows = execute(Operation::Rows {
        schema: "public".into(),
        relation: "windows_fixture".into(),
        page: Page::default(),
    })
    .map_err(|_| "Rows failed")?;
    assert_eq!(
        rows.rows,
        vec![vec![
            Some("9007199254740993".into()),
            Some("日本".into()),
            None,
            Some("".into())
        ]]
    );
    execute(Operation::Columns {
        schema: "public".into(),
        relation: "windows_fixture".into(),
    })
    .map_err(|_| "Columns failed")?;
    execute(Operation::Indexes {
        schema: "public".into(),
        relation: "windows_fixture".into(),
    })
    .map_err(|_| "Indexes failed")?;
    let filtered = execute(Operation::Rows {
        schema: "public".into(),
        relation: "windows_fixture".into(),
        page: Page {
            limit: 50,
            offset: 0,
            sort: vec![Sort {
                column: "id".into(),
                direction: Direction::Desc,
            }],
            filters: vec![Filter {
                column: "payload".into(),
                operator: FilterOperator::Eq,
                value: Some("日本".into()),
            }],
        },
    })
    .map_err(|_| "Bound filter failed")?;
    assert_eq!(filtered.rows, rows.rows);
    let make_target = |transport: Transport| -> Target {
        serde_json::from_value(serde_json::json!({"kind":"external","host":host,"port":port,"user":user,"password":"wrong-fixture-password","transport":match transport{Transport::Loopback=>"loopback",Transport::VerifyFull=>"verifyFull"}})).unwrap()
    };
    let bad = explorer
        .connect(Connect {
            confirmed: true,
            database: session.database.clone(),
            target: make_target(Transport::Loopback),
        })
        .map_err(|_| "Bad-password descriptor failed")?;
    assert_eq!(
        explorer
            .execute(
                &managed,
                Request {
                    job_id: format!("{:032x}", rand::random::<u128>()),
                    session_id: bad.id.clone(),
                    operation: Operation::Schemas
                }
            )
            .unwrap_err()
            .code,
        Code::ConnectionFailed
    );
    explorer
        .disconnect(SessionRequest { session_id: bad.id })
        .map_err(|_| "Disconnect failed")?;
    assert_eq!(
        explorer
            .connect(Connect {
                confirmed: true,
                database: session.database.clone(),
                target: make_target(Transport::VerifyFull)
            })
            .unwrap_err()
            .code,
        Code::Unavailable
    );
    let job = format!("{:032x}", rand::random::<u128>());
    let owner = explorer.clone();
    let service = managed.clone();
    let id = session.id.clone();
    let started = job.clone();
    let task = std::thread::spawn(move || {
        owner.execute(
            &service,
            Request {
                job_id: started,
                session_id: id,
                operation: Operation::Query {
                    sql: "SELECT pg_catalog.pg_sleep(30)".into(),
                    parameters: vec![],
                    mode: QueryMode::ReadOnly,
                    confirmed: true,
                },
            },
        )
    });
    let active="SELECT count(*)::text FROM pg_catalog.pg_stat_activity WHERE application_name='fairway-postgresql-job' AND pid<>pg_catalog.pg_backend_pid() AND state='active' AND query LIKE '%pg_sleep(30)%'";
    let deadline = Instant::now() + Duration::from_secs(8);
    let mut observed = false;
    while Instant::now() < deadline {
        let result = execute(query(active, false))
            .map_err(|error| operation_failure("Activity observer", error))?;
        if result
            .rows
            .first()
            .and_then(|r| r.first())
            .and_then(|v| v.as_deref())
            == Some("1")
        {
            observed = true;
            break;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    explorer
        .cancel(Cancel { job_id: job })
        .map_err(|_| "Cancel dispatch failed")?;
    let result = task.join().map_err(|_| "Query thread failed")?;
    assert!(observed, "Query was not observed active");
    assert_eq!(result.unwrap_err().code, Code::Cancelled);
    let result = execute(query(active, false)).map_err(|_| "Post-cancel observer failed")?;
    assert_eq!(result.rows[0][0].as_deref(), Some("0"));
    // Metadata integrity is checked before any DLL is loaded or server contacted.
    let shadow = input.root.join("tampered-runtime");
    std::fs::create_dir_all(shadow.join("php/bin"))
        .map_err(|_| "Could not create fixture runtime copy")?;
    for entry in std::fs::read_dir(layout.runtime.join("php/bin"))
        .map_err(|_| "Could not read bundled client directory")?
    {
        let entry = entry.map_err(|_| "Could not inspect bundled client directory entry")?;
        if entry
            .path()
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|e| e.eq_ignore_ascii_case("dll"))
        {
            std::fs::copy(entry.path(), shadow.join("php/bin").join(entry.file_name()))
                .map_err(|_| "Could not copy bundled client fixture")?;
        }
    }
    use std::io::Write;
    std::fs::OpenOptions::new()
        .append(true)
        .open(shadow.join("php/bin/libpq.dll"))
        .and_then(|mut file| file.write_all(b"tampered"))
        .map_err(|_| "Could not modify the client fixture copy")?;
    let tampered = Managed::new(Some(Layout {
        runtime: shadow,
        ..layout
    }));
    assert_eq!(
        explorer
            .execute(
                &tampered,
                Request {
                    job_id: format!("{:032x}", rand::random::<u128>()),
                    session_id: session.id.clone(),
                    operation: Operation::Schemas
                }
            )
            .unwrap_err()
            .code,
        Code::Unavailable
    );
    explorer
        .disconnect(SessionRequest {
            session_id: session.id,
        })
        .map_err(|_| "Disconnect failed")?;
    println!("Windows PostgreSQL: exact values, catalogs, filters, SQL consent, authentication, observed cancellation and DLL tamper refusal passed");
    Ok(())
}

#[cfg(test)]
#[test]
fn fixture_contract_typechecks_without_running_a_server() {
    let _: fn() -> Result<(), String> = run;
}

#[cfg(test)]
#[test]
fn worker_failure_diagnostic_does_not_echo_server_messages() {
    use fairway_core::postgresql::explorer_contract::{Code, Error, Outcome};

    let error = Error {
        code: Code::ConnectionFailed,
        message: "fixture-password-in-untrusted-message".into(),
        sql_state: None,
        position: None,
        outcome: Outcome::NotStarted,
    };
    assert_eq!(
        operation_failure("Schema request", error),
        "Schema request: ConnectionFailed (details withheld)"
    );
}
