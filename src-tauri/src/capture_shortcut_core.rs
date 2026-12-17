use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};

struct Registration {
    owner: String,
    shortcut: String,
    active: Arc<AtomicBool>,
}

#[derive(Default)]
pub struct CaptureShortcutRegistry {
    session: String,
    registered: Option<Registration>,
}

pub fn require_main_window(label: &str) -> Result<(), String> {
    if label == "main" {
        Ok(())
    } else {
        Err("The main FRIDAY window owns quick capture shortcuts.".into())
    }
}

impl CaptureShortcutRegistry {
    pub fn claim(
        &mut self,
        session: String,
        release: impl FnMut(&str) -> Result<(), String>,
    ) -> Result<(), String> {
        if session.is_empty() {
            return Err("A shortcut session is required.".into());
        }
        self.release_current(release)?;
        self.session = session;
        Ok(())
    }

    pub fn register(
        &mut self,
        session: &str,
        owner: String,
        shortcut: String,
        release: impl FnMut(&str) -> Result<(), String>,
        register: impl FnOnce(Arc<AtomicBool>) -> Result<(), String>,
    ) -> Result<(), String> {
        if session.is_empty() || session != self.session {
            return Err(
                "This shortcut session is no longer current. Reopen the main window.".into(),
            );
        }
        if owner.is_empty() || owner.len() > 128 || shortcut.is_empty() || shortcut.len() > 80 {
            return Err("The shortcut request is invalid.".into());
        }
        self.release_current(release)?;
        let active = Arc::new(AtomicBool::new(true));
        if let Err(failure) = register(Arc::clone(&active)) {
            active.store(false, Ordering::Release);
            return Err(failure);
        }
        self.registered = Some(Registration {
            owner,
            shortcut,
            active,
        });
        Ok(())
    }

    pub fn release(
        &mut self,
        session: &str,
        owner: &str,
        release: impl FnMut(&str) -> Result<(), String>,
    ) -> Result<bool, String> {
        if session != self.session
            || !self
                .registered
                .as_ref()
                .is_some_and(|value| value.owner == owner)
        {
            return Ok(false);
        }
        self.release_current(release)?;
        Ok(true)
    }

    fn release_current(
        &mut self,
        mut release: impl FnMut(&str) -> Result<(), String>,
    ) -> Result<(), String> {
        if let Some(owned) = &self.registered {
            // Already queued callbacks cannot act after revocation, even if OS cleanup fails.
            owned.active.store(false, Ordering::Release);
            release(&owned.shortcut)?;
        }
        self.registered = None;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    fn bind(
        state: &mut CaptureShortcutRegistry,
        session: &str,
        owner: &str,
        calls: &RefCell<Vec<String>>,
    ) -> Arc<AtomicBool> {
        let active = RefCell::new(None);
        state
            .register(
                session,
                owner.into(),
                "Ctrl+Alt+Space".into(),
                |key| {
                    calls.borrow_mut().push(format!("release:{key}"));
                    Ok(())
                },
                |flag| {
                    *active.borrow_mut() = Some(flag);
                    calls.borrow_mut().push("register".into());
                    Ok(())
                },
            )
            .unwrap();
        active.into_inner().unwrap()
    }

    #[test]
    fn main_window_owns_the_namespace() {
        assert!(require_main_window("main").is_ok());
        for label in ["bar", "browser", "business-search-1"] {
            assert!(require_main_window(label).is_err());
        }
    }

    #[test]
    fn page_reload_revokes_and_replaces_only_our_registration() {
        let mut state = CaptureShortcutRegistry::default();
        let calls = RefCell::new(Vec::new());
        state
            .claim("page-one".into(), |_| {
                panic!("No previous capture registration")
            })
            .unwrap();
        let old = bind(&mut state, "page-one", "lease-one", &calls);
        state
            .claim("page-two".into(), |key| {
                calls.borrow_mut().push(format!("release:{key}"));
                Ok(())
            })
            .unwrap();
        assert!(!old.load(Ordering::Acquire));
        let new = bind(&mut state, "page-two", "lease-two", &calls);
        assert!(new.load(Ordering::Acquire));
        assert_eq!(
            calls.into_inner(),
            ["register", "release:Ctrl+Alt+Space", "register"]
        );
    }

    #[test]
    fn stale_sessions_and_releases_cannot_touch_the_new_owner() {
        let mut state = CaptureShortcutRegistry::default();
        let calls = RefCell::new(Vec::new());
        state.claim("new-page".into(), |_| Ok(())).unwrap();
        let current = bind(&mut state, "new-page", "new-owner", &calls);
        assert!(!state
            .release("old-page", "old-owner", |_| panic!("Stale cleanup"))
            .unwrap());
        assert!(!state
            .release("new-page", "old-owner", |_| panic!("Wrong lease"))
            .unwrap());
        assert!(state
            .register(
                "old-page",
                "late-owner".into(),
                "Ctrl+Alt+A".into(),
                |_| panic!("Stale unregister"),
                |_| panic!("Stale register")
            )
            .is_err());
        assert!(current.load(Ordering::Acquire));
        assert_eq!(calls.into_inner(), ["register"]);
    }

    #[test]
    fn failed_registration_never_claims_or_releases_someone_elses_shortcut() {
        let mut state = CaptureShortcutRegistry::default();
        state.claim("page".into(), |_| Ok(())).unwrap();
        let flag = RefCell::new(None);
        assert!(state
            .register(
                "page",
                "owner".into(),
                "Alt+Space".into(),
                |_| panic!("Not our binding"),
                |active| {
                    *flag.borrow_mut() = Some(active);
                    Err("Already registered".into())
                }
            )
            .is_err());
        assert!(!flag.into_inner().unwrap().load(Ordering::Acquire));
        assert!(!state
            .release("page", "owner", |_| panic!(
                "Failed registrations aren't owned"
            ))
            .unwrap());
    }

    #[test]
    fn failed_cleanup_retains_ownership_for_retry_and_blocks_replacement() {
        let mut state = CaptureShortcutRegistry::default();
        let calls = RefCell::new(Vec::new());
        state.claim("old".into(), |_| Ok(())).unwrap();
        let old = bind(&mut state, "old", "owner", &calls);
        assert!(state
            .claim("new".into(), |_| Err("OS release failed".into()))
            .is_err());
        assert!(!old.load(Ordering::Acquire));
        assert!(state
            .register(
                "new",
                "new-owner".into(),
                "Ctrl+Alt+A".into(),
                |_| panic!("Unclaimed session"),
                |_| panic!("Unclaimed session")
            )
            .is_err());
        state
            .claim("new".into(), |key| {
                calls.borrow_mut().push(format!("release:{key}"));
                Ok(())
            })
            .unwrap();
        let new = bind(&mut state, "new", "new-owner", &calls);
        assert!(new.load(Ordering::Acquire));
    }
}
