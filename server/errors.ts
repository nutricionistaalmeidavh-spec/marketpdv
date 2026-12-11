/** Erro de regra de negócio ou de entrada: a mensagem vai para a tela como está (pt-BR). */
export class AppError extends Error {
  readonly status: number;
  readonly extra: Record<string, unknown> | undefined;
  constructor(status: number, message: string, extra?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}
export const ruleError = (message: string, extra?: Record<string, unknown>) => new AppError(400, message, extra);
export const check: (cond: unknown, message: string) => asserts cond = (cond, message) => {
  if (!cond) throw ruleError(message);
};
