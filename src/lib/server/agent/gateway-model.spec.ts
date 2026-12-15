import type { PiTool, TranscriptContext } from './pi-durable'
import { describe, expect, it } from 'vitest'
import { getCurrentTool, getCurrentTraceGroupId, runWithTrace, runWithTool } from '$lib/server/activity/trace-context'
import {
  assistantMessageFromGatewayResponse,
  buildToolNameCodec,
  createGatewayProviderApi,
  gatewayModelDescriptor,
  toOpenAiMessages,
} from './gateway-model'

const model = gatewayModelDescriptor()
const TRACE = { groupId: '22222222-2222-4222-8222-222222222222', counter: { tokens: 0 } }
const WIRE_NAME_RE = /^[a-zA-Z0-9_-]{1,64}$/

function makeTool(name: string, description = `Tool ${name}`): PiTool {
  return {
    name,
    description,
    parameters: { type: 'object', properties: {} },
  } as unknown as PiTool
}

describe('the gateway provider stream', () => {
  it("runs the call in its conversation's trace, never the ambient one (shared durable scheduler)", async () => {
    let seen: { trace?: string; tool?: string } | undefined
    const api = createGatewayProviderApi({
      resolveCall: async () => ({ userId: 'alice', task: 'assistant.turn', trace: TRACE }),
      complete: async () => {
        seen = { trace: getCurrentTraceGroupId(), tool: getCurrentTool() }
        return { choices: [{ message: { content: 'hi' }, finish_reason: 'stop' }] }
      },
    })
    // Another reply's trace (inside one of its tools) happens to be ambient where the stream starts.
    await runWithTrace('33333333-3333-4333-8333-333333333333', () =>
      runWithTool('drive.list', async () => {
        await api.stream(model, { messages: [] } as never, { sessionId: 's' } as never).result()
      }),
    )
    expect(seen).toEqual({ trace: TRACE.groupId, tool: undefined })
  })

  it('streams a reasoning block as thinking events, then the text', async () => {
    const api = createGatewayProviderApi({
      resolveCall: async () => ({ userId: 'alice', task: 'assistant.turn', trace: TRACE }),
      complete: async () => ({
        choices: [{ message: { content: 'hi', reasoning_content: 'Think.' }, finish_reason: 'stop' }],
      }),
    })
    const events = api.stream(model, { messages: [] } as never, { sessionId: 's' } as never)
    const seen: string[] = []
    for await (const event of events) seen.push(event.type)
    expect(seen).toEqual(['start', 'thinking_start', 'thinking_delta', 'thinking_end', 'text_start', 'text_delta', 'text_end', 'done'])
    const message = await events.result()
    expect(message.content[0]).toEqual({ type: 'thinking', thinking: 'Think.' })
  })

  it('an aborted request (the conversation was stopped) ends at once as aborted, without waiting for the gateway', async () => {
    const api = createGatewayProviderApi({
      complete: () => new Promise(() => {}), // the gateway never answers
      resolveCall: async () => ({ userId: 'alice', task: 'assistant.turn', trace: TRACE }),
    })
    const ac = new AbortController()
    const events = api.stream(model, { messages: [] } as never, { sessionId: 's', signal: ac.signal } as never)
    ac.abort()
    const message = await events.result()
    expect(message.stopReason).toBe('aborted')
  })

  it('encodes dotted tool names on the wire and decodes tool calls back to original kernel names', async () => {
    let seenTools: string[] = []
    const api = createGatewayProviderApi({
      resolveCall: async () => ({ userId: 'alice', task: 'assistant.turn', trace: TRACE }),
      complete: async (input) => {
        seenTools = (input.tools ?? []).map((t) => (t as { function: { name: string } }).function.name)
        return {
          choices: [
            {
              message: {
                role: 'assistant',
                content: '',
                tool_calls: [
                  {
                    id: 'c1',
                    type: 'function',
                    function: { name: 'messages__post', arguments: '{"body":"hello"}' },
                  },
                ],
              },
              finish_reason: 'tool_calls',
            },
          ],
          usage: { prompt_tokens: 5, completion_tokens: 3 },
        }
      },
    })

    const gpt5Model = gatewayModelDescriptor('openai/gpt-5-mini')
    const context = {
      messages: [
        {
          role: 'system',
          content: 'You are a co-worker.',
          toolsAdded: [makeTool('ee'), makeTool('messages.post')],
          timestamp: 0,
        },
        { role: 'user', content: 'Say hi', timestamp: 1 },
      ],
    } as unknown as TranscriptContext

    const events = api.stream(gpt5Model, context, { sessionId: 's1' } as never)
    const message = await events.result()

    expect(seenTools).toEqual(['ee', 'messages__post'])
    expect(message.stopReason).toBe('toolUse')
    expect(message.content).toEqual([
      { type: 'toolCall', id: 'c1', name: 'messages.post', arguments: { body: 'hello' } },
    ])
  })

  it("a question's last step (budget used up): the note goes last, no tool may be called, a tool call returned anyway is dropped", async () => {
    let seen: { toolChoice?: string; tools: number; last?: { role: string; content: string } } | undefined
    const api = createGatewayProviderApi({
      resolveCall: async () => ({
        userId: 'alice',
        task: 'assistant.turn',
        trace: TRACE,
        finalStep: { reason: 'steps', note: '[harness note] The budget for this question is used up.' },
      }),
      complete: async (input) => {
        seen = { toolChoice: input.toolChoice, tools: (input.tools ?? []).length, last: input.messages.at(-1) }
        return {
          choices: [
            {
              message: {
                content: 'Here is what I found so far.',
                tool_calls: [{ id: 'c1', type: 'function', function: { name: 'ee', arguments: '{"args":["tool","list"]}' } }],
              },
              finish_reason: 'tool_calls',
            },
          ],
        }
      },
    })
    const context = {
      messages: [
        { role: 'system', content: 'You are the brain.', toolsAdded: [makeTool('ee')], timestamp: 0 },
        { role: 'user', content: 'Find everything about Acme', timestamp: 1 },
      ],
    } as unknown as TranscriptContext
    const message = await api.stream(model, context, { sessionId: 's1' } as never).result()
    // Declared (the history may hold tool calls), but none may be called.
    expect(seen).toEqual({
      toolChoice: 'none',
      tools: 1,
      last: { role: 'system', content: '[harness note] The budget for this question is used up.' },
    })
    expect(message.stopReason).toBe('stop')
    expect(message.content).toEqual([{ type: 'text', text: 'Here is what I found so far.' }])
  })

  it('a step within the budget sends no tool_choice and no note', async () => {
    let seen: { toolChoice?: string; last?: string } | undefined
    const api = createGatewayProviderApi({
      resolveCall: async () => ({ userId: 'alice', task: 'assistant.turn', trace: TRACE }),
      complete: async (input) => {
        seen = { toolChoice: input.toolChoice, last: input.messages.at(-1)?.role }
        return { choices: [{ message: { content: 'hi' }, finish_reason: 'stop' }] }
      },
    })
    const context = {
      messages: [
        { role: 'system', content: 'You are the brain.', toolsAdded: [makeTool('ee')], timestamp: 0 },
        { role: 'user', content: 'Hi', timestamp: 1 },
      ],
    } as unknown as TranscriptContext
    await api.stream(model, context, { sessionId: 's1' } as never).result()
    expect(seen).toEqual({ toolChoice: undefined, last: 'user' })
  })

  it('caps tools at 128 for openai/gpt-5-mini with ee first and priority namespaces preserved, while DeepSeek receives all tools', async () => {
    const priorityNames = [
      'messages.post',
      'drive.list_files',
      'tasks.assign',
      'memory.search',
      'coworkers.list',
      'org.chart',
      'contacts.list',
      'email.send',
      'calendar.list_events',
    ]
    const extraTools = Array.from({ length: 150 }, (_, i) => makeTool(`extra.tool_${i}`))
    const allTools = [...extraTools, ...priorityNames.map((n) => makeTool(n)), makeTool('ee')]
    expect(allTools).toHaveLength(160)

    const context = {
      messages: [
        {
          role: 'system',
          content: 'You are a co-worker.',
          toolsAdded: allTools,
          timestamp: 0,
        },
        { role: 'user', content: 'Check tasks', timestamp: 1 },
      ],
    } as unknown as TranscriptContext

    let gptTools: string[] = []
    let gptSystem = ''
    let deepseekTools: string[] = []
    let deepseekSystem = ''

    const api = createGatewayProviderApi({
      resolveCall: async () => ({ userId: 'alice', task: 'assistant.turn', trace: TRACE }),
      complete: async (input) => {
        const names = (input.tools ?? []).map((t) => (t as { function: { name: string } }).function.name)
        const sys = input.messages.find((m) => m.role === 'system')?.content ?? ''
        if (input.modelOverride === 'openai/gpt-5-mini') {
          gptTools = names
          gptSystem = sys
        } else {
          deepseekTools = names
          deepseekSystem = sys
        }
        return {
          choices: [{ message: { role: 'assistant', content: 'done' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 1, completion_tokens: 1 },
        }
      },
    })

    const gptEvents = api.stream(gatewayModelDescriptor('openai/gpt-5-mini'), context, { sessionId: 's1' } as never)
    await gptEvents.result()

    expect(gptTools).toHaveLength(128)
    expect(gptTools[0]).toBe('ee')
    for (const name of priorityNames) {
      expect(gptTools).toContain(name.replace(/\./g, '__'))
    }
    for (const wireName of gptTools) {
      expect(wireName).toMatch(WIRE_NAME_RE)
    }
    expect(gptSystem).toContain('You are a co-worker.')
    expect(gptSystem).toMatch(/additional company tools.*`ee`/i)

    const deepseekEvents = api.stream(
      gatewayModelDescriptor('~deepseek/deepseek-flash-latest'),
      context,
      { sessionId: 's2' } as never,
    )
    await deepseekEvents.result()

    expect(deepseekTools).toHaveLength(160)
    expect(deepseekSystem).toBe('You are a co-worker.')
  })
})

describe('buildToolNameCodec and multi-turn wire encoding', () => {
  it('keeps ee unchanged and bijectively maps dotted, invalid, colliding, and overlong names within 64 chars', () => {
    const longName = `ns.${'x'.repeat(80)}`
    const invalidName = 'foo/bar:baz'
    const names = [
      'ee',
      'messages.post',
      'website.list_pages',
      'a.b.c',
      'a.b',
      'a__b',
      longName,
      invalidName,
    ]

    const codec = buildToolNameCodec(names)
    expect(codec.toWire('ee')).toBe('ee')
    expect(codec.toWire('messages.post')).toBe('messages__post')
    expect(codec.toWire('website.list_pages')).toBe('website__list_pages')
    expect(codec.toWire('a.b.c')).toBe('a__b__c')
    expect(codec.toWire('a__b')).toBe('a__b')
    expect(codec.toWire('a.b')).not.toBe('a__b')

    const wireNames = names.map((n) => codec.toWire(n))
    expect(new Set(wireNames).size).toBe(names.length)
    for (const wire of wireNames) {
      expect(wire).toMatch(WIRE_NAME_RE)
    }
    for (const original of names) {
      expect(codec.fromWire(codec.toWire(original))).toBe(original)
    }

    // Reverse insertion order still avoids collisions
    const reverseCodec = buildToolNameCodec(['a__b', 'a.b'])
    expect(reverseCodec.toWire('a__b')).toBe('a__b')
    expect(reverseCodec.toWire('a.b')).not.toBe('a__b')
    expect(reverseCodec.toWire('a.b')).toMatch(WIRE_NAME_RE)
    expect(reverseCodec.fromWire(reverseCodec.toWire('a.b'))).toBe('a.b')
    expect(reverseCodec.fromWire(reverseCodec.toWire('a__b'))).toBe('a__b')
  })

  it('encodes multi-turn tool_calls in toOpenAiMessages (including historical tool calls not in current tools) and decodes via codec', () => {
    const context = {
      messages: [
        {
          role: 'system',
          content: 'System prompt',
          toolsAdded: [makeTool('ee'), makeTool('messages.post')],
          timestamp: 0,
        },
        { role: 'user', content: 'go', timestamp: 1 },
        {
          role: 'assistant',
          content: [
            { type: 'toolCall', id: 'c1', name: 'messages.post', arguments: { body: 'hi' } },
            { type: 'toolCall', id: 'c2', name: 'legacy.old_tool', arguments: { id: 1 } },
          ],
          timestamp: 2,
        },
        {
          role: 'toolResult',
          toolCallId: 'c1',
          toolName: 'messages.post',
          content: [{ type: 'text', text: '{"ok":true}' }],
          isError: false,
          timestamp: 3,
        },
        {
          role: 'toolResult',
          toolCallId: 'c2',
          toolName: 'legacy.old_tool',
          content: [{ type: 'text', text: '{"done":true}' }],
          isError: false,
          timestamp: 4,
        },
      ],
    } as unknown as TranscriptContext

    const codec = buildToolNameCodec(['ee', 'messages.post', 'legacy.old_tool'])
    const withCodec = toOpenAiMessages(context, codec)
    const assistantWithCodec = withCodec.find((m) => m.role === 'assistant')
    expect(assistantWithCodec?.tool_calls?.map((c) => c.function.name)).toEqual([
      'messages__post',
      'legacy__old_tool',
    ])

    const implicitCodec = toOpenAiMessages(context)
    const assistantImplicit = implicitCodec.find((m) => m.role === 'assistant')
    expect(assistantImplicit?.tool_calls?.map((c) => c.function.name)).toEqual([
      'messages__post',
      'legacy__old_tool',
    ])

    const decoded = assistantMessageFromGatewayResponse(
      {
        choices: [
          {
            message: {
              content: '',
              tool_calls: [{ id: 'c3', function: { name: 'messages__post', arguments: '{"body":"hi"}' } }],
            },
            finish_reason: 'tool_calls',
          },
        ],
      },
      model,
      'sess',
      codec,
    )
    expect(decoded.content).toEqual([
      { type: 'toolCall', id: 'c3', name: 'messages.post', arguments: { body: 'hi' } },
    ])
  })
})

describe('assistantMessageFromGatewayResponse', () => {

  it('sends earlier questions as what was said: their tool calls and results stay out, the current question keeps its own (progressive disclosure)', () => {
    const context = {
      messages: [
        { role: 'system', content: 'System prompt', toolsAdded: [makeTool('ee')], timestamp: 0 },
        { role: 'user', content: 'what is in my calendar?', timestamp: 1 },
        { role: 'assistant', content: [{ type: 'toolCall', id: 'old1', name: 'ee', arguments: { args: ['tool', 'run', 'calendar.list'] } }], timestamp: 2 },
        { role: 'toolResult', toolCallId: 'old1', toolName: 'ee', content: [{ type: 'text', text: 'BIG OLD RESULT' }], isError: false, timestamp: 3 },
        { role: 'assistant', content: [{ type: 'text', text: 'Two meetings today.' }], timestamp: 4 },
        { role: 'user', content: 'what is Ony doing?', timestamp: 5 },
        { role: 'assistant', content: [{ type: 'toolCall', id: 'new1', name: 'ee', arguments: { args: ['tool', 'run', 'messages.presence'] } }], timestamp: 6 },
        { role: 'toolResult', toolCallId: 'new1', toolName: 'ee', content: [{ type: 'text', text: 'online' }], isError: false, timestamp: 7 },
      ],
    } as unknown as TranscriptContext

    const sent = toOpenAiMessages(context)
    expect(sent.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'user', 'assistant', 'tool'])
    expect(JSON.stringify(sent)).not.toContain('BIG OLD RESULT')
    expect(JSON.stringify(sent)).not.toContain('old1')
    expect(sent[2]).toMatchObject({ role: 'assistant', content: 'Two meetings today.' })
    expect(sent[4]?.tool_calls?.map((c) => c.id)).toEqual(['new1'])
    expect(sent[5]).toMatchObject({ role: 'tool', tool_call_id: 'new1', content: 'online' })
  })
  it("keeps the provider's reasoning (reasoning_content, or OpenRouter-style reasoning) as a thinking block before the text", () => {
    const deepseek = assistantMessageFromGatewayResponse(
      { choices: [{ message: { content: 'hi', reasoning_content: 'The user greets me.' }, finish_reason: 'stop' }] },
      model,
      'sess',
    )
    expect(deepseek.content).toEqual([
      { type: 'thinking', thinking: 'The user greets me.' },
      { type: 'text', text: 'hi' },
    ])
    const openrouter = assistantMessageFromGatewayResponse(
      { choices: [{ message: { content: 'hi', reasoning: 'Greeting.' }, finish_reason: 'stop' }] },
      model,
      'sess',
    )
    expect(openrouter.content[0]).toEqual({ type: 'thinking', thinking: 'Greeting.' })
    const none = assistantMessageFromGatewayResponse(
      { choices: [{ message: { content: 'hi', reasoning_content: '' }, finish_reason: 'stop' }] },
      model,
      'sess',
    )
    expect(none.content).toEqual([{ type: 'text', text: 'hi' }])
  })

  it('never sends reasoning back to the provider (outbound history carries text and tool calls only)', () => {
    const wire = toOpenAiMessages({
      messages: [
        { role: 'user', content: 'go', timestamp: 1 },
        {
          role: 'assistant',
          content: [
            { type: 'thinking', thinking: 'secret chain' },
            { type: 'text', text: 'done' },
          ],
          timestamp: 2,
        },
      ],
    } as never)
    expect(wire).toEqual([
      { role: 'user', content: 'go' },
      { role: 'assistant', content: 'done' },
    ])
  })

  it('maps text + usage', () => {
    const m = assistantMessageFromGatewayResponse(
      { choices: [{ message: { content: 'hi' }, finish_reason: 'stop' }], usage: { prompt_tokens: 3, completion_tokens: 2 } },
      model,
      'sess',
    )
    expect(m.stopReason).toBe('stop')
    expect(m.content).toEqual([{ type: 'text', text: 'hi' }])
    expect(m.usage).toMatchObject({ input: 3, output: 2 })
  })

  it('maps tool calls with parsed arguments', () => {
    const m = assistantMessageFromGatewayResponse(
      {
        choices: [
          {
            message: { content: '', tool_calls: [{ id: 'c1', function: { name: 'memory.search', arguments: '{"q":"x"}' } }] },
            finish_reason: 'tool_calls',
          },
        ],
      },
      model,
      'sess',
    )
    expect(m.stopReason).toBe('toolUse')
    expect(m.content).toEqual([{ type: 'toolCall', id: 'c1', name: 'memory.search', arguments: { q: 'x' } }])
  })

  it('malformed tool arguments become argumentsError, never a silent guess', () => {
    const m = assistantMessageFromGatewayResponse(
      { choices: [{ message: { tool_calls: [{ id: 'c1', function: { name: 't', arguments: '{oops' } }] }, finish_reason: 'tool_calls' }] },
      model,
      'sess',
    )
    expect(m.content[0]).toMatchObject({ type: 'toolCall', arguments: {}, argumentsError: expect.stringMatching(/not valid JSON/) })
  })

  it('fails loud on a response without choices or with an unknown finish reason', () => {
    expect(() => assistantMessageFromGatewayResponse({}, model, 's')).toThrow(/no choices/)
    // An unknown finish reason becomes an error-state message (the stream reports it), never a guessed "stop".
    const m = assistantMessageFromGatewayResponse({ choices: [{ message: { content: 'x' }, finish_reason: 'weird' }] }, model, 's')
    expect(m.stopReason).toBe('error')
    expect(m.errorMessage).toMatch(/unsupported finish_reason/)
  })
})
