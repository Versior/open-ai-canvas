//go:build windows

package runtime

import (
	"os"

	"golang.org/x/sys/windows"
)

func runtimeProcessAlive(pid int) bool {
	if pid <= 0 {
		return true
	}
	handle, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION, false, uint32(pid))
	if err != nil {
		return false
	}
	_ = windows.CloseHandle(handle)
	return true
}

// Windows does not expose POSIX mode bits. Ownership is checked against the
// process token and the Administrators owner commonly applied to service data.
// The descriptor must also have a DACL; a null DACL would make the directory
// world-writable.
func directoryPrivateAndOwned(path string, info os.FileInfo) bool {
	return info.IsDir() && directoryOwnedByCurrentUser(path, info)
}

func directoryOwnedByCurrentUser(path string, _ os.FileInfo) bool {
	descriptor, err := windows.GetNamedSecurityInfo(path, windows.SE_FILE_OBJECT, windows.OWNER_SECURITY_INFORMATION|windows.DACL_SECURITY_INFORMATION)
	if err != nil {
		return false
	}
	owner, _, err := descriptor.Owner()
	if err != nil || owner == nil {
		return false
	}
	user, err := windows.GetCurrentProcessToken().GetTokenUser()
	if err != nil || user == nil || user.User.Sid == nil {
		return false
	}
	admin, err := windows.StringToSid("S-1-5-32-544")
	if err != nil || (!owner.Equals(user.User.Sid) && !owner.Equals(admin)) {
		return false
	}
	dacl, _, err := descriptor.DACL()
	return err == nil && dacl != nil
}

func markerPrivate(path string, info os.FileInfo) bool {
	return info.Mode().IsRegular() && directoryOwnedByCurrentUser(path, info)
}
