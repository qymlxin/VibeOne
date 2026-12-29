package catalog

import (
	"context"
	"errors"
	"math"
	"slices"

	"github.com/jackc/pgx/v5"
	"github.com/qymlxin/VibeOne/services/delivery/internal/domain"
)

// List reads the project installations and global catalog in one statement.
// Module bytes never enter catalog responses, even for administrators.
func List(ctx context.Context, tx pgx.Tx, project string, admin bool) ([]Entry, error) {
	rows, err := tx.Query(ctx, `SELECT c.plugin, COALESCE(p.generation,0), COALESCE(p.enabled,false),
			COALESCE(p.config,'{}'::jsonb), COALESCE(i.digest,''), i.manifest,
			COALESCE(n.digest,''), n.manifest
		FROM vo_app_catalog c
		LEFT JOIN vo_project_apps p ON p.project=$1 AND p.plugin=c.plugin
		LEFT JOIN vo_app_packages i ON i.digest=p.digest
		LEFT JOIN vo_app_packages n ON $2 AND n.digest=c.digest
		WHERE $2 OR p.enabled ORDER BY c.plugin`, project, admin)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := []Entry{}
	for rows.Next() {
		var entry Entry
		var installed, candidate string
		var current, next []byte
		if err := rows.Scan(&entry.ID, &entry.Generation, &entry.Enabled, &entry.Config, &installed, &current, &candidate, &next); err != nil {
			return nil, err
		}
		entry.Installed, err = descriptor(entry.ID, installed, current)
		if err != nil {
			return nil, err
		}
		if admin {
			entry.Candidate, err = descriptor(entry.ID, candidate, next)
			if err != nil {
				return nil, err
			}
		}
		list = append(list, entry)
	}
	return list, rows.Err()
}

func descriptor(id, digest string, raw []byte) (*Package, error) {
	if digest == "" {
		return nil, nil
	}
	m, err := parseManifest(raw)
	if err != nil || m.ID != id {
		return nil, conflict("插件清单无法读取，请联系运维")
	}
	return &Package{Digest: digest, Manifest: m}, nil
}

type change struct {
	Type        string         `json:"type"`
	ID          string         `json:"id"`
	Generation  *int           `json:"generation"`
	Digest      string         `json:"digest"`
	Permissions []string       `json:"permissions"`
	Config      map[string]any `json:"config"`
}

func decode(raw []byte) (change, error) {
	var c change
	if domain.ValidateJSON(raw) != nil || !object(raw, &c, "type", "id", "generation", "digest", "permissions", "config") ||
		!validID(c.ID) || c.Generation == nil || *c.Generation < 0 || *c.Generation >= math.MaxInt32 {
		return c, invalid("请核对插件编号与预期代次")
	}
	switch c.Type {
	case "plugin.install", "plugin.update":
		if !digestPattern.MatchString(c.Digest) || c.Permissions == nil || c.Config == nil {
			return c, invalid("请确认插件摘要、权限和设置")
		}
	case "plugin.configure":
		if !object(raw, &c, "type", "id", "generation", "config") || c.Config == nil {
			return c, invalid("请核对配置命令")
		}
	case "plugin.enable", "plugin.disable", "plugin.uninstall":
		if !object(raw, &c, "type", "id", "generation") {
			return c, invalid("命令含有多余字段")
		}
	default:
		return c, invalid("不支持此插件命令")
	}
	return c, nil
}

// Apply is part of the caller's replay, audit and outbox transaction.
// A tombstone keeps generations increasing across removal and reinstallation.
func Apply(ctx context.Context, tx pgx.Tx, scope domain.Scope, raw []byte) (domain.Result, error) {
	var result domain.Result
	if !scope.Member.Allowed("admin") {
		return result, domain.Fail(403, "forbidden", "仅项目管理员可以管理插件")
	}
	c, err := decode(raw)
	if err != nil {
		return result, err
	}
	if c.Type == "plugin.install" || c.Type == "plugin.update" {
		// A concurrent staging operation cannot swap the candidate between
		// approval and commit. Other projects can still install this package.
		var candidate string
		err = tx.QueryRow(ctx, `SELECT digest FROM vo_app_catalog WHERE plugin=$1 FOR SHARE`, c.ID).Scan(&candidate)
		if errors.Is(err, pgx.ErrNoRows) {
			return result, missing()
		}
		if err != nil {
			return result, err
		}
		if c.Digest != candidate {
			return result, conflict("候选版本已变化，请重新确认")
		}
	}
	var generation int
	var digest string
	var enabled bool
	var config map[string]any
	err = tx.QueryRow(ctx, `SELECT generation,COALESCE(digest,''),enabled,config FROM vo_project_apps
		WHERE project=$1 AND plugin=$2 FOR UPDATE`, scope.Project, c.ID).Scan(&generation, &digest, &enabled, &config)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return result, err
	}
	if *c.Generation != generation {
		return result, conflict("插件状态已变化，请刷新后操作")
	}
	if (c.Type == "plugin.install") != (digest == "") {
		return result, conflict("请核对插件安装状态")
	}

	switch c.Type {
	case "plugin.update", "plugin.install", "plugin.configure", "plugin.enable":
		replace := c.Type == "plugin.update" || c.Type == "plugin.install"
		if replace {
			if digest == c.Digest {
				return result, conflict("已经是这个版本")
			}
			digest = c.Digest
		}
		m, _, err := verified(ctx, tx, digest)
		if err != nil {
			return result, err
		}
		if m.ID != c.ID {
			return result, conflict("插件标识不一致")
		}
		if replace && !slices.Equal(c.Permissions, m.Permissions) {
			return result, domain.Fail(403, "permission_mismatch", "请明确确认候选插件所需的全部权限")
		}
		if c.Type == "plugin.enable" {
			if enabled {
				return result, conflict("插件已启用")
			}
			c.Config = config
		}
		config, err = m.settings(c.Config)
		if err != nil {
			return result, err
		}
		if c.Type == "plugin.install" || c.Type == "plugin.enable" {
			enabled = true
		}
	case "plugin.disable":
		if !enabled {
			return result, conflict("插件已停用")
		}
		enabled = false
	case "plugin.uninstall":
		enabled, digest, config = false, "", map[string]any{}
	}
	if generation == 0 {
		// The absent row cannot be locked. A unique key decides concurrent
		// first installs, including a race with a different configuration.
		tag, err := tx.Exec(ctx, `INSERT INTO vo_project_apps(project,plugin,generation,enabled,digest,config)
			VALUES ($1,$2,1,$3,$4,$5) ON CONFLICT(project,plugin) DO NOTHING`,
			scope.Project, c.ID, enabled, digest, config)
		if err != nil {
			return result, err
		}
		if tag.RowsAffected() != 1 {
			return result, conflict("已有成员安装该插件，请刷新")
		}
	} else {
		_, err = tx.Exec(ctx, `UPDATE vo_project_apps SET generation=generation+1,enabled=$3,digest=NULLIF($4,''),config=$5
			WHERE project=$1 AND plugin=$2`, scope.Project, c.ID, enabled, digest, config)
		if err != nil {
			return result, err
		}
	}
	result.ID, result.Type, result.Version = c.ID, c.Type, generation+1
	result.Note = "项目插件状态变更"
	return result, nil
}

// Granted looks up the exact installed package, independent of the staged candidate.
func Granted(ctx context.Context, tx pgx.Tx, project, permission string) (bool, error) {
	var granted bool
	err := tx.QueryRow(ctx, `SELECT EXISTS(
  SELECT 1 FROM vo_project_apps a JOIN vo_app_packages p USING(plugin,digest)
  WHERE a.project=$1 AND a.enabled AND (convert_from(p.manifest,'UTF8')::jsonb->'permissions') ? $2)`, project, permission).Scan(&granted)
	return granted, err
}
