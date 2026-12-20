{{- define "vo.recovery.validate" -}}
{{- $v := .Values -}}
{{- if not (regexMatch `^[a-z]([-a-z0-9]{0,51}[a-z0-9])?$` .Release.Name) -}}
  {{- fail "Choose a short lower-case Job name starting with a letter." -}}
{{- end -}}
{{- $name := `^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$` -}}
{{- if or (ne $v.namespace .Release.Namespace) (not (regexMatch $name $v.namespace)) -}}
  {{- fail "Confirm that the values namespace matches the release namespace." -}}
{{- end -}}
{{- if or (not (regexMatch $name $v.snapshot)) (gt (len $v.snapshot) 32) -}}
  {{- fail "Choose a snapshot identifier up to 32 lower-case letters, digits and inner hyphens." -}}
{{- end -}}
{{- if or (not (regexMatch `^(([a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?\.)+[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?|localhost)(:[1-9][0-9]{0,4})?(/[a-z0-9]+(([._]|__|-+)[a-z0-9]+)*)+@sha256:[0-9a-f]{64}$` $v.image)) (gt (len (first (splitList "@" $v.image))) 255) (hasPrefix "registry.example/" $v.image) -}}
  {{- fail "Use an approved fully qualified service image digest." -}}
{{- end -}}
{{- $port := trimPrefix ":" (regexFind ":[0-9]+$" (first (splitList "/" $v.image))) -}}
{{- if and $port (gt (int $port) 65535) -}}{{ fail "Invalid registry port." }}{{- end -}}
{{- if or (not (regexMatch $name $v.archive)) (not (regexMatch $name $v.keySecret)) (eq $v.keySecret $v.pullSecret) (and $v.pullSecret (not (regexMatch $name $v.pullSecret))) -}}
  {{- fail "Supply a dedicated archive claim, key Secret and optional separate image pull Secret." -}}
{{- end -}}
{{- $backup := eq $v.action "backup" -}}
{{- $restore := eq $v.action "restore" -}}
{{- if not (has $v.action (list "backup" "verify" "drill" "restore")) -}}
  {{- fail "Choose backup, verify, drill or restore." -}}
{{- end -}}
{{- if or $backup $restore -}}
  {{- if or (not (regexMatch $name $v.source)) (eq $v.source $v.archive) -}}
    {{- fail "The original data claim must be distinct from the archive." -}}
  {{- end -}}
{{- else if $v.source -}}
  {{- fail "Verification and rehearsal do not accept a source claim." -}}
{{- end -}}
{{- if $restore -}}
  {{- if or (not (regexMatch $name $v.target)) (eq $v.source $v.target) (eq $v.archive $v.target) -}}
    {{- fail "Restore only to a distinct new claim." -}}
  {{- end -}}
{{- else if $v.target -}}
  {{- fail "A writable target is allowed only for restore." -}}
{{- end -}}
{{- if or (and $backup $v.sha256) (and (not $backup) (not (regexMatch `^[0-9a-f]{64}$` $v.sha256))) -}}
  {{- fail "Supply the trusted database SHA-256 only when reading a snapshot." -}}
{{- end -}}
{{- end -}}
