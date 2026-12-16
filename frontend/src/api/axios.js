import axios from 'axios'

let csrfToken = null

const api = axios.create({
  baseURL: '/api',
  withCredentials: true,
  timeout: 15000,
  headers: { 'Content-Type': 'application/json' }
})

export async function initCsrf() {
  try {
    const { data } = await api.get('/csrf-token')
    csrfToken = data.csrfToken
  } catch {}
}

export function sendForm(method, url, form, onProgress) {
  return api.request({
    method,
    url,
    data: form,
    timeout: 120000,
    headers: { 'Content-Type': 'multipart/form-data' },
    onUploadProgress: ({ loaded, total }) => onProgress?.(total ? Math.round((loaded / total) * 100) : 100)
  })
}

api.interceptors.request.use(config => {
  if (['post', 'put', 'delete', 'patch'].includes(config.method?.toLowerCase())) {
    config.headers['X-CSRF-Token'] = csrfToken || ''
  }
  return config
})

api.interceptors.response.use(
  res => res,
  async err => {
    const { status, data } = err.response ?? {}

    if (status === 403 && data?.code === 'CSRF' && !err.config.retried) {
      await initCsrf()
      return api.request({ ...err.config, retried: true })
    }
    if (status === 401 && window.location.pathname !== '/login') {
      window.location.href = data?.code === 'SESSION_ENDED' ? '/login?ended' : '/login'
    }
    return Promise.reject(err)
  }
)

export default api
