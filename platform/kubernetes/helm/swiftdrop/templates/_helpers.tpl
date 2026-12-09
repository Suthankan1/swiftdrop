{{/*
Expand the name of the chart.
*/}}
{{- define "swiftdrop.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" }}
{{- end }}

{{/*
Create a default fully qualified app name.
*/}}
{{- define "swiftdrop.fullname" -}}
{{- if .Values.fullnameOverride }}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- $name := default .Chart.Name .Values.nameOverride }}
{{- if contains $name .Release.Name }}
{{- .Release.Name | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" }}
{{- end }}
{{- end }}
{{- end }}

{{/*
Create chart name and version as used by the chart label.
*/}}
{{- define "swiftdrop.chart" -}}
{{- printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" }}
{{- end }}

{{/*
Common labels
*/}}
{{- define "swiftdrop.labels" -}}
helm.sh/chart: {{ include "swiftdrop.chart" . }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
app.kubernetes.io/part-of: swiftdrop
{{- end }}

{{/*
Selector labels for a component
Usage: {{ include "swiftdrop.selectorLabels" (dict "context" . "component" "api-gateway") }}
*/}}
{{- define "swiftdrop.selectorLabels" -}}
app.kubernetes.io/name: {{ .component }}
app.kubernetes.io/instance: {{ .context.Release.Name }}
{{- end }}

{{/*
Component labels
Usage: {{ include "swiftdrop.componentLabels" (dict "context" . "component" "api-gateway") }}
*/}}
{{- define "swiftdrop.componentLabels" -}}
{{ include "swiftdrop.labels" .context }}
{{ include "swiftdrop.selectorLabels" . }}
app.kubernetes.io/version: {{ .context.Chart.AppVersion | quote }}
{{- end }}

{{/*
Render container image reference (prefers immutable digest when present)
Usage: {{ include "swiftdrop.image" .Values.accounts.image }}
*/}}
{{- define "swiftdrop.image" -}}
{{- if .digest -}}
{{- printf "%s@%s" .repository .digest -}}
{{- else if .tag -}}
{{- printf "%s:%s" .repository .tag -}}
{{- else -}}
{{- .repository -}}
{{- end -}}
{{- end }}

{{/*
Render imagePullSecrets list for workloads.
Supports global.imagePullSecrets as either list of dicts (e.g. - name: my-secret)
or list of strings (e.g. - my-secret).
Usage: {{ include "swiftdrop.imagePullSecrets" . }}
*/}}
{{- define "swiftdrop.imagePullSecrets" -}}
{{- $raw := list }}
{{- if and .Values.global .Values.global.imagePullSecrets }}
  {{- $raw = .Values.global.imagePullSecrets }}
{{- end }}
{{- $pullSecrets := list }}
{{- range $raw }}
  {{- if kindIs "map" . }}
    {{- $pullSecrets = append $pullSecrets . }}
  {{- else }}
    {{- $pullSecrets = append $pullSecrets (dict "name" .) }}
  {{- end }}
{{- end }}
{{- if (not (empty $pullSecrets)) }}
imagePullSecrets:
  {{- toYaml $pullSecrets | nindent 2 }}
{{- end }}
{{- end }}

{{/*
Render internal gRPC TLS environment entries for ConfigMaps when grpcTls.enabled is true.
Usage: {{- include "swiftdrop.grpcTlsConfig" . | nindent 2 }}
*/}}
{{- define "swiftdrop.grpcTlsConfig" -}}
{{- if and .Values.grpcTls .Values.grpcTls.enabled }}
{{- $mount := .Values.grpcTls.mountPath | default "/etc/swiftdrop/grpc-tls" }}
SWIFTDROP_GRPC_TLS_ENABLED: "true"
SWIFTDROP_GRPC_TLS_CERT: {{ printf "%s/server.crt" $mount | quote }}
SWIFTDROP_GRPC_TLS_KEY: {{ printf "%s/server.key" $mount | quote }}
SWIFTDROP_GRPC_TLS_CA: {{ printf "%s/ca.crt" $mount | quote }}
{{- end }}
{{- end }}

{{/*
Render internal gRPC TLS volumeMount when grpcTls.enabled is true.
Usage: {{- include "swiftdrop.grpcTlsVolumeMount" . | nindent 12 }}
*/}}
{{- define "swiftdrop.grpcTlsVolumeMount" -}}
{{- if and .Values.grpcTls .Values.grpcTls.enabled }}
- name: grpc-tls
  mountPath: {{ .Values.grpcTls.mountPath | default "/etc/swiftdrop/grpc-tls" | quote }}
  readOnly: true
{{- end }}
{{- end }}

{{/*
Render internal gRPC TLS volume definition when grpcTls.enabled is true.
Usage: {{- include "swiftdrop.grpcTlsVolume" . | nindent 8 }}
*/}}
{{- define "swiftdrop.grpcTlsVolume" -}}
{{- if and .Values.grpcTls .Values.grpcTls.enabled }}
- name: grpc-tls
  secret:
    secretName: {{ .Values.grpcTls.secretName | default "swiftdrop-grpc-tls" | quote }}
    defaultMode: 0440
{{- end }}
{{- end }}

