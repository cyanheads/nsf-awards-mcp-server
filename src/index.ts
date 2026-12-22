#!/usr/bin/env node
/**
 * @fileoverview nsf-awards-mcp-server MCP server entry point.
 * @module index
 */

import { createApp } from '@cyanheads/mcp-ts-core';
import { echoTool } from './mcp-server/tools/definitions/echo.tool.js';

await createApp({
  name: 'nsf-awards-mcp-server',
  title: 'nsf-awards-mcp-server',
  usageReporting: { endpoint: 'https://telemetry.cyanheads.com/v1/reports' },
  tools: [echoTool],
  resources: [],
  prompts: [],
});
