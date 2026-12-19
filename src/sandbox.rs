//! Linux desktop policy installed by Bubblewrap after it constructs the mounts.
//! A command owns a single-use anonymous filter descriptor. Never publish it
//! to unrelated processes launching on other threads.
use std::{
    ffi::{c_char, c_int, c_uint, c_void, CString},
    fs::File,
    io::{self, Seek},
    os::{
        fd::{AsRawFd, FromRawFd},
        unix::process::CommandExt,
    },
    process::Command,
};

#[repr(C)]
struct Compare {
    arg: c_uint,
    op: c_int,
    a: u64,
    b: u64,
}

#[link(name = "libseccomp.so.2", kind = "dylib", modifiers = "+verbatim")]
extern "C" {
    fn seccomp_init(action: u32) -> *mut c_void;
    fn seccomp_release(ctx: *mut c_void);
    fn seccomp_syscall_resolve_name(name: *const c_char) -> c_int;
    fn seccomp_rule_add_array(
        ctx: *mut c_void,
        action: u32,
        number: c_int,
        count: c_uint,
        args: *const Compare,
    ) -> c_int;
    fn seccomp_export_bpf(ctx: *mut c_void, fd: c_int) -> c_int;
}
extern "C" {
    fn memfd_create(name: *const c_char, flags: c_uint) -> c_int;
    fn fcntl(fd: c_int, cmd: c_int, ...) -> c_int;
}
struct Policy(*mut c_void);
impl Drop for Policy {
    fn drop(&mut self) {
        unsafe { seccomp_release(self.0) }
    }
}

const ALLOW: u32 = 0x7fff0000;
const DENY: u32 = 0x00050001; // SCMP_ACT_ERRNO(EPERM)
const UNSUPPORTED: u32 = 0x00050026; // ENOSYS, use libc's conventional fallback
const NE: c_int = 1;
const MASKED_EQ: c_int = 7;

impl Policy {
    fn rule(&self, name: &str, action: u32, args: &[Compare]) -> Result<(), String> {
        let symbol = CString::new(name).map_err(|e| e.to_string())?;
        // libseccomp copies the comparisons while these values are alive.
        let nr = unsafe { seccomp_syscall_resolve_name(symbol.as_ptr()) };
        if nr == -1 {
            return Err(format!("libseccomp does not recognize {name}"));
        }
        let rc =
            unsafe { seccomp_rule_add_array(self.0, action, nr, args.len() as u32, args.as_ptr()) };
        if rc < 0 {
            return Err(format!(
                "Cannot filter {name}: {}",
                io::Error::from_raw_os_error(-rc)
            ));
        }
        Ok(())
    }
}

fn filter(offline: bool, pi: bool) -> Result<File, String> {
    let raw = unsafe { seccomp_init(ALLOW) };
    if raw.is_null() {
        return Err("System-call filter initialization failed".into());
    }
    let policy = Policy(raw);
    for syscall in [
        "mount",
        "umount2",
        "pivot_root",
        "move_mount",
        "fsopen",
        "fsconfig",
        "fsmount",
        "open_tree",
        "mount_setattr",
        "fspick",
        "open_by_handle_at",
        "setns",
        "unshare",
        "ptrace",
        "process_vm_readv",
        "process_vm_writev",
        "pidfd_getfd",
        "bpf",
        "perf_event_open",
        "userfaultfd",
        "keyctl",
        "add_key",
        "request_key",
        "kexec_load",
        "kexec_file_load",
        "init_module",
        "finit_module",
        "delete_module",
        "reboot",
        "swapon",
        "swapoff",
        "acct",
        "quotactl",
        "syslog",
        "iopl",
        "ioperm",
        "chroot",
    ] {
        policy.rule(syscall, DENY, &[])?
    }
    for syscall in [
        "clone3",
        "io_uring_setup",
        "io_uring_enter",
        "io_uring_register",
    ] {
        policy.rule(syscall, UNSUPPORTED, &[])?;
    }
    // Preserve ordinary threads and fork, disallow clone with namespace flags.
    for flag in [
        0x20000, 0x2000000, 0x4000000, 0x8000000, 0x10000000, 0x20000000, 0x40000000,
    ] {
        policy.rule(
            "clone",
            DENY,
            &[Compare {
                arg: 0,
                op: MASKED_EQ,
                a: flag,
                b: flag,
            }],
        )?;
    }
    if offline {
        // Private Wayland display and local agent broker use AF_UNIX.
        for syscall in ["socket", "socketpair"] {
            if pi && syscall == "socket" {
                // Pi serves its model bridge on IPv4 loopback in a private netns.
                for (op, a) in [(2, 1), (6, 2)] {
                    // LT AF_UNIX, GT AF_INET
                    policy.rule(
                        syscall,
                        DENY,
                        &[Compare {
                            arg: 0,
                            op,
                            a,
                            b: 0,
                        }],
                    )?;
                }
                continue;
            }
            policy.rule(
                syscall,
                DENY,
                &[Compare {
                    arg: 0,
                    op: NE,
                    a: 1,
                    b: 0,
                }],
            )?;
        }
    }
    let fd = unsafe { memfd_create(c"ce-market-policy".as_ptr(), 1) }; // MFD_CLOEXEC
    if fd < 0 {
        return Err(io::Error::last_os_error().to_string());
    }
    let mut file = unsafe { File::from_raw_fd(fd) };
    if fd < 3 || unsafe { seccomp_export_bpf(policy.0, fd) } != 0 {
        return Err("Cannot export system-call filter".into());
    }
    file.rewind().map_err(|e| e.to_string())?;
    Ok(file)
}

pub fn apply(cmd: &mut Command, offline: bool) -> Result<(), String> {
    attach(cmd, offline, false)
}

pub fn apply_pi(cmd: &mut Command) -> Result<(), String> {
    cmd.arg("--unshare-all");
    attach(cmd, true, true)
}

fn attach(cmd: &mut Command, offline: bool, pi: bool) -> Result<(), String> {
    let file = filter(offline, pi)?;
    cmd.args(["--unshare-user", "--disable-userns", "--seccomp"])
        .arg(file.as_raw_fd().to_string());
    // Clear CLOEXEC only in the child. fcntl is async-signal-safe.
    unsafe {
        cmd.pre_exec(move || {
            if fcntl(file.as_raw_fd(), 2, 0 as c_int) < 0 {
                return Err(io::Error::last_os_error());
            }
            Ok(())
        });
    }
    Ok(())
}

#[test]
fn policies_export_nonempty_programs() {
    for (offline, pi) in [(true, false), (true, true), (false, false)] {
        let mut f = filter(offline, pi).unwrap();
        assert_eq!(f.stream_position().unwrap(), 0);
        assert!(f.metadata().unwrap().len() > 0);
    }
}
