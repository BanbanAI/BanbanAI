import { Body, Controller, Delete, Get, Logger, Post, Req, Res, UseGuards } from "@nestjs/common";
import { Request, Response } from "express";
import { NoLocalAuthGuard } from "../../auth/guards/local-auth.guard";
import { AgentGatewayAuthGuard } from "../agent-token.guard";
import { AgentDaemonManager } from "../daemon/agent-daemon.manager";

@Controller("mcp")
export class AgentMcpController {
  private readonly logger = new Logger("AgentMcpController");

  constructor(private readonly daemon: AgentDaemonManager) {}

  @Post()
  @NoLocalAuthGuard()
  @UseGuards(AgentGatewayAuthGuard)
  async handlePost(@Req() req: Request, @Res() res: Response, @Body() body: unknown) {
    const context = req.agentGateway;
    if (!context) {
      res.status(401).json({
        jsonrpc: "2.0",
        error: { code: -32001, message: "Unauthorized" },
        id: null,
      });
      return;
    }

    try {
      const result = await this.daemon.request("mcp.handle", {
        authorization: req.headers.authorization,
        context,
        message: body,
        ip: req.ip || "",
      });
      if (result === null || result === undefined) {
        res.status(202).end();
        return;
      }
      res.status(200).json(result);
    } catch (error) {
      this.logger.warn(`mcp request failed: ${error instanceof Error ? error.message : String(error)}`);
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: "2.0",
          error: { code: -32603, message: "Internal server error" },
          id: null,
        });
      }
    }
  }

  @Get()
  @NoLocalAuthGuard()
  @UseGuards(AgentGatewayAuthGuard)
  handleGet(@Res() res: Response) {
    res.setHeader("Allow", "POST");
    res.status(405).json({
      jsonrpc: "2.0",
      error: { code: -32000, message: "Method not allowed" },
      id: null,
    });
  }

  @Delete()
  @NoLocalAuthGuard()
  @UseGuards(AgentGatewayAuthGuard)
  handleDelete(@Res() res: Response) {
    res.status(200).end();
  }
}