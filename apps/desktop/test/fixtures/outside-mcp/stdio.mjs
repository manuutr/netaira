// The fixture server (server.ts) as a local program over stdio: Node runs the .ts by stripping its types.
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { build } from './server.ts'

await build({ calls: [], auth: [] }).connect(new StdioServerTransport())
