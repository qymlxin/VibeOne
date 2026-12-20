export const engineLabels = {
  docker: 'Docker',
  compose: 'Docker Compose',
  podman: 'Podman',
  swarm: 'Docker Swarm',
  pm2: 'PM2',
  systemd: 'systemd',
  nginx: 'NGINX',
  traefik: 'Traefik',
  caddy: 'Caddy',
  haproxy: 'HAProxy',
  supervisor: 'Supervisor',
}

export function businessLabel(kind?: string) {
  return kind === 'json' ? 'JSON 字段匹配' : kind === 'text' ? '纯文本匹配' : '仅检查 HTTP 连通性'
}
