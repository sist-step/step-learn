import { backend } from './backend'
import { createMcpHandlers, mcpRoutes } from './handlers'

export default mcpRoutes(createMcpHandlers(backend))

export const hasMcpGrant = backend.store.hasGrant
