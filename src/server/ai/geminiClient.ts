import { GoogleGenAI } from '@google/genai';
import { validateGeminiApiKeyConfig } from '../envConfig';

let cachedAiClient: GoogleGenAI | null = null;

export function getGeminiClient(): GoogleGenAI {
  if (cachedAiClient) return cachedAiClient;
  const check = validateGeminiApiKeyConfig(process.env);
  if (!check.configured) {
    throw new Error(
      check.invalidReason ||
        'GEMINI_API_KEY is missing or unconfigured. Please configure your server-only GEMINI_API_KEY.'
    );
  }
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  cachedAiClient = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
  return cachedAiClient;
}

export const PROOFLY_AI_MODEL = 'gemini-3.5-flash-lite';
