export {};

declare global {
  interface Window {
    notesDesktop?: {
      openExternalSearch: (engine: 'baidu' | 'google', text: string) => Promise<{ ok: boolean; error?: string }>;
      deepseekChat: (payload: {
        apiKey: string;
        baseUrl: string;
        model: string;
        messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
        temperature?: number;
      }) => Promise<{
        choices?: Array<{ message?: { content?: string } }>;
      }>;
    };
  }
}
