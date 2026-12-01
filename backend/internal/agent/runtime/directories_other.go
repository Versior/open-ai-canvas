//go:build !unix && !windows

package runtime

import "os"

// Unknown process liveness is treated as active; do not reclaim another owner's directory.
func runtimeProcessAlive(int) bool                             { return true }
func directoryPrivateAndOwned(_ string, _ os.FileInfo) bool    { return true }
func directoryOwnedByCurrentUser(_ string, _ os.FileInfo) bool { return true }
func markerPrivate(_ string, _ os.FileInfo) bool               { return true }
