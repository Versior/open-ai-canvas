package app

import (
	"bytes"
	"image/color"
	"strings"
	"testing"
)

func TestObjectTransferAdmission(t *testing.T) {
	s, db := newMediaRecoveryTestService(t)
	userID := seedMediaTask(t, db, providerConfig{}).UserID
	ref := func(owner, name string, second color.NRGBA) providerMedia {
		t.Helper()
		data := regionFixture(t, 2, color.NRGBA{A: 255}, second)
		r, _, err := s.storeResource(owner, "image", name, "image/png", int64(len(data)), 0, 0, 0, bytes.NewReader(data), nil, true)
		if err != nil {
			t.Fatal(err)
		}
		return providerMedia{ID: r.ID, Name: name, StorageKey: "resource:" + r.ID}
	}
	target := ref(userID, "original.png", color.NRGBA{G: 30, A: 255})
	source := ref(userID, "transfer-source", color.NRGBA{B: 12, A: 255})
	mask := ref(userID, "mask.png", color.NRGBA{})
	foreign := ref("other-owner", "transfer-source", color.NRGBA{R: 88, A: 255})
	for _, tc := range []struct {
		name          string
		refs          []providerMedia
		consent, want bool
	}{
		{"valid", []providerMedia{target, source}, true, true}, {"no-consent", []providerMedia{target, source}, false, false},
		{"missing", []providerMedia{target}, true, false}, {"swapped", []providerMedia{source, target}, true, false},
		{"duplicate", []providerMedia{target, target}, true, false}, {"mask-as-source", []providerMedia{target, {ID: "source", Name: "transfer-source", StorageKey: mask.StorageKey}}, true, false},
		{"unowned-source", []providerMedia{target, foreign}, true, false}, {"extra", []providerMedia{target, source, source}, true, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, err := s.loadStrictRegionInputs(userID, canvasGenerationInput{Mode: "image", ReferenceImages: tc.refs, Mask: &mask, Metadata: map[string]any{"edit": strictRegionEdit, "objectTransfer": true, "transferRightsConfirmed": tc.consent}})
			if (err == nil) != tc.want {
				t.Fatalf("unexpected transfer admission: %v", err)
			}
		})
	}
	for _, meta := range []map[string]any{{"objectTransfer": true, "transferRightsConfirmed": true, "edit": "region-reference"}, {"objectTransfer": false, "transferRightsConfirmed": true, "edit": strictRegionEdit}, {"transferRightsConfirmed": true, "edit": strictRegionEdit}, {"objectTransfer": true, "modelTryOn": true, "transferRightsConfirmed": true, "edit": strictRegionEdit}} {
		job, err := s.CreateTask(testGroupUserID(s), CreateTaskRequest{Type: "canvas_image", Prompt: "迁移", Input: map[string]any{"mode": "image", "metadata": meta}})
		if job != nil || err == nil || !strings.Contains(err.Error(), "迁移") {
			t.Fatalf("expected transfer-specific rejection, got %v", err)
		}
	}
}
