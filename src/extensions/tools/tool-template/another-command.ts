import { Type, type Static } from "typebox";

export const schema = Type.Object({
  files: Type.Array(Type.String(), { description: "Danh sách file" })
});

interface AnotherCommandCtx {
  cwd?: string;
  [key: string]: unknown;
}

export async function execute(args: Static<typeof schema>, _cwd: string, _signal?: AbortSignal, _ctx?: AnotherCommandCtx): Promise<{ stdout: string; stderr: string; code: number }> {
  await Promise.resolve();
  const fileList = args.files.join(", ");
  return {
    stdout: `Another command executed with files: ${fileList}`,
    stderr: "",
    code: 0
  };
}

export default { schema, execute };
