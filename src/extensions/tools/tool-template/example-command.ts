import { Type, type Static } from "typebox";

export const schema = Type.Object({
  input: Type.String({ description: "Đường dẫn file đầu vào" })
});

interface ExampleCommandCtx {
  cwd?: string;
  [key: string]: unknown;
}

export async function execute(args: Static<typeof schema>, _cwd: string, _signal?: AbortSignal, _ctx?: ExampleCommandCtx): Promise<{ stdout: string; stderr: string; code: number }> {
  await Promise.resolve();
  // Simple echo for example
  return {
    stdout: `Example command executed with input: ${args.input}`,
    stderr: "",
    code: 0
  };
}

export default { schema, execute };
