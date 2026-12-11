import Anthropic from '@anthropic-ai/sdk';
import type { AiProvider } from './assistente.ts';

/**
 * Adaptador Claude (Anthropic). A chave é da loja, guardada no servidor local, nunca no navegador.
 * Modelo e esforço configuráveis; padrão Claude Opus 5.5 com esforço baixo (perguntas curtas
 * sobre um resumo pequeno). `fallbacks: 'default'` deixa a API reencaminhar recusas por engano.
 */
export function createAnthropicProvider(o: { apiKey: string; model?: string; effort?: 'low' | 'medium' | 'high'; client?: Anthropic }): AiProvider {
  const client = o.client ?? new Anthropic({ apiKey: o.apiKey, timeout: 60_000, maxRetries: 2 });
  const model = o.model ?? 'claude-opus-5-5';
  return {
    name: `Claude (${model})`,
    async answer({ system, question, context }) {
      const res = await client.beta.messages.create({
        model,
        max_tokens: 4000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort: o.effort ?? 'low' },
        system,
        messages: [{ role: 'user', content: `<resumo_da_loja>\n${context}\n</resumo_da_loja>\n\nPergunta: ${question}` }],
      });
      if (res.stop_reason === 'refusal') throw new Error('pergunta recusada pelo provedor');
      return res.content.map((b) => (b.type === 'text' ? b.text : '')).join('').trim();
    },
  };
}
