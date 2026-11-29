package app

import (
	"encoding/json"
	"strings"

	"yingce/backend/internal/model"
	"yingce/backend/internal/repository"
)

func sameStrictRegionConnection(a, b model.ModelChannel) bool {
	return strings.TrimRight(a.BaseURL, "/") == strings.TrimRight(b.BaseURL, "/") && a.APIFormat == b.APIFormat && a.ProxyURL == b.ProxyURL && a.HeadersJSON == b.HeadersJSON && a.APIKey == b.APIKey && a.SecretKey == b.SecretKey
}

// Called under the channel configuration lock in the same transaction as the connection change.
// Also consume versions for unverified image models: an already open editor tested the old connection.
func revokeChannelStrictRegion(repo *repository.Repository, channelID string) error {
	items, err := repo.ChannelModels(channelID, true)
	if err != nil {
		return err
	}
	for _, item := range items {
		if item.Capability != "image" {
			continue
		}
		cfg, err := DecodeModelCapabilityConfig(item.CapabilityConfigJSON)
		if err != nil {
			return err
		}
		fields := map[string]any{"capability_version": item.CapabilityVersion + 1}
		if cfg != nil && cfg.Image != nil && cfg.Image.References.StrictRegionVerified {
			cfg.clearStrictRegionVerification()
			raw, err := json.Marshal(cfg)
			if err != nil {
				return err
			}
			fields["capability_config_json"] = string(raw)
		}
		if err := repo.UpdateChannelModelBatch(&item, &item, fields, false, false); err != nil {
			return err
		}
	}
	return nil
}

// The picker exposes one mask contract per model, not per price tier. Disable strict mode
// for the whole choice if an active SKU could execute a different, untested upstream.
func (cfg *ModelCapabilityConfig) restrictStrictRegionToTestedSKU(item *model.ChannelModel) {
	if cfg == nil || cfg.Image == nil || !cfg.Image.References.StrictRegionVerified {
		return
	}
	upstream := firstNonEmpty(item.ProviderModelKey, item.ModelKey)
	if item.ProtocolRelease == "" {
		cfg.clearStrictRegionVerification()
		return
	}
	for _, tier := range item.PriceTiers {
		if tier.Enabled && tier.PriceConfigured && firstNonEmpty(tier.ProviderModelKey, upstream) != upstream {
			cfg.clearStrictRegionVerification()
			return
		}
	}
}
