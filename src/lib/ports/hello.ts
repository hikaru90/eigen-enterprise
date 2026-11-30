/**
 * Ports of the hello fixture (contracts/fixtures/official-modules/hello): types only.
 * `hello.greeter` greets someone by name; hello's own tool reaches it through `ctx.ports`.
 */
export type HelloGreeter = { greet: (name: string) => string }
