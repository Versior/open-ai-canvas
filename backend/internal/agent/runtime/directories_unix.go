//go:build unix

package runtime

import (
	"os"
	"syscall"
)

func runtimeProcessAlive(pid int) bool {
	if pid <= 0 {
		return true
	}
	return syscall.Kill(pid, 0) != syscall.ESRCH
}

func directoryPrivateAndOwned(_ string, info os.FileInfo) bool {
	return info.Mode().Perm()&0o077 == 0 && directoryOwnedByCurrentUser("", info)
}

func directoryOwnedByCurrentUser(_ string, info os.FileInfo) bool {
	stat, ok := info.Sys().(*syscall.Stat_t)
	return ok && stat.Uid == uint32(os.Getuid())
}

func markerPrivate(_ string, info os.FileInfo) bool { return info.Mode().Perm()&0o077 == 0 }
