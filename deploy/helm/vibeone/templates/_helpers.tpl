{{- define "vibeone.selector" -}}
app.kubernetes.io/name: vibeone-service
app.kubernetes.io/instance: {{ .Release.Name | quote }}
{{- end -}}

{{- define "vibeone.meta" -}}
name: {{ printf "vo-%s" .Release.Name | quote }}
labels:
  {{- include "vibeone.selector" . | nindent 2 }}
  app.kubernetes.io/managed-by: {{ .Release.Service | quote }}
  helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | quote }}
{{- end -}}

{{- define "vibeone.validate" -}}
{{- $v := .Values -}}
{{- if not (regexMatch `^[a-z]([-a-z0-9]{0,51}[a-z0-9])?$` .Release.Name) -}}
  {{- fail "Use a release name starting with a letter, up to 53 lowercase letters, digits and inner hyphens." -}}
{{- end -}}
{{- if or (not (regexMatch `^([a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?\.)+[a-z]([-a-z0-9]{0,61}[a-z0-9])?$` $v.hostname)) (gt (len $v.hostname) 253) (eq $v.hostname "delivery.example") -}}
  {{- fail "Choose one approved lowercase DNS hostname without a path or port." -}}
{{- end -}}
{{- if or (not (regexMatch `^(([a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?\.)+[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?|localhost)(:[1-9][0-9]{0,4})?(/[a-z0-9]+(([._]|__|-+)[a-z0-9]+)*)+@sha256:[0-9a-f]{64}$` $v.image)) (gt (len (first (splitList "@" $v.image))) 255) (hasPrefix "registry.example/" $v.image) -}}
  {{- fail "Set image to a fully qualified registry repository and approved sha256 manifest digest." -}}
{{- end -}}
{{- $port := trimPrefix ":" (regexFind ":[0-9]+$" (first (splitList "/" $v.image))) -}}
{{- if and $port (gt (int $port) 65535) -}}{{ fail "Invalid registry port." }}{{- end -}}
{{- if eq $v.credentials $v.pullSecret -}}{{ fail "Use a dedicated image pull Secret." }}{{- end -}}
{{- if and (eq $v.route.kind "ingress") (or (eq $v.route.tlsSecret $v.credentials) (eq $v.route.tlsSecret $v.pullSecret)) -}}
  {{- fail "Use a dedicated TLS Secret." -}}
{{- end -}}
{{- end -}}
