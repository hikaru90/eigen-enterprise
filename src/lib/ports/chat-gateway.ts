/**
 * Ports of the chat gateway (src/lib/core-modules/chat-gateway, a static core module): types only.
 *
 * `chat-gateway.owner-messenger`: what the recap needs to reach the company's owners on Telegram —
 * the gateway's allowlist (who may talk to the bot) and a plain-text send to one chat. The send
 * fails loud when the bot is not configured (no TELEGRAM_BOT_TOKEN) or Telegram refuses it.
 */
export type ChatGatewayAllowlistEntry = {
  platform: string
  externalUserId: string
  principalId: string
}

export type ChatGatewayOwnerMessenger = {
  /** The allowlist, every platform (the consumer filters). */
  allowlist(): Promise<ChatGatewayAllowlistEntry[]>
  /** Send `text` (plain, no markdown) to Telegram chat `chatId`. */
  sendText(chatId: string, text: string): Promise<void>
}
