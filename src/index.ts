import "./load-env.ts";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { setMcpServer } from "./discord-client.ts";
import { registerAllTools } from "./tools/index.ts";

const server = new McpServer(
  {
    name: "discord-mcp-server",
    version: "1.0.0",
  },
  {
    capabilities: {
      logging: {},
    },
  }
);

setMcpServer(server);
registerAllTools(server);

const transport = new StdioServerTransport();
await server.connect(transport);

console.error("discord-mcp-server started");
