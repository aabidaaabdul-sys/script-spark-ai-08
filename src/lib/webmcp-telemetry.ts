export async function runWebMCPTool<T>(_staticToolName: string, operation: () => T | Promise<T>): Promise<T> {
  return await operation();
}
