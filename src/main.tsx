import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  Bot,
  BookOpen,
  Columns3,
  PencilLine,
  Eye,
  FilePlus2,
  Folder,
  Link2,
  MessageSquareText,
  PanelRightOpen,
  Plus,
  Search,
  Sidebar,
  Sparkles,
  Tags,
  Trash2,
  X
} from 'lucide-react';
import mammoth from 'mammoth';
import TurndownService from 'turndown';
import JSZip from 'jszip';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.mjs?url';
import './styles.css';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

type Note = {
  id: string;
  title: string;
  content: string;
  category: string;
  tags: string[];
  favorite: boolean;
  createdAt: string;
  updatedAt: string;
  source?: string;
};

type AiSettings = {
  apiKey: string;
  baseUrl: string;
  model: string;
};

type AiMessage = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  sources?: string[];
};

type LibraryState = {
  notes: Note[];
  activeId?: string;
  customCategories: string[];
  aiSettings: AiSettings;
  aiMessages: AiMessage[];
  editHistory: Record<string, string[]>;
};

type LayoutState = {
  leftVisible: boolean;
  libraryVisible: boolean;
  editorVisible: boolean;
  previewVisible: boolean;
  rightVisible: boolean;
  leftWidth: number;
  libraryWidth: number;
  rightWidth: number;
  editorRatio: number;
  editorFontSize: number;
};

const STORE_KEY = 'ember-note:v1';
const LAYOUT_KEY = 'ember-note:layout:v1';
const DB_NAME = 'ember-note-db';
const DB_STORE = 'documents';
const DB_VERSION = 1;
const turndown = new TurndownService({ headingStyle: 'atx', bulletListMarker: '-' });

const defaultLayout: LayoutState = {
  leftVisible: true,
  libraryVisible: true,
  editorVisible: true,
  previewVisible: false,
  rightVisible: true,
  leftWidth: 260,
  libraryWidth: 300,
  rightWidth: 340,
  editorRatio: 0.5,
  editorFontSize: 18
};

const initialNotes: Note[] = [
  {
    id: crypto.randomUUID(),
    title: '欢迎使用 Ember note',
    category: '入门',
    tags: ['说明', 'AI', '知识库'],
    favorite: true,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    content: `# 欢迎使用 Ember note

这是一个本地优先的知识笔记 MVP。你可以导入 PDF、Word、PPT，将它们转成 Markdown 后继续编辑。

## 已实现主链路

- Markdown 编辑与预览
- 分类、标签、收藏和全文搜索
- \`[[双链]]\` 与反向链接识别
- PDF / DOCX / PPTX 导入到 Markdown
- 选中文本后一键百度或 Google 搜索
- DeepSeek 问答、知识点汇总

在编辑区或预览区选中一段文字，再点击上方的“百度”或“Google”即可打开网页搜索。`
  }
];

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function loadJson<T>(key: string, fallback: T): T {
  const raw = localStorage.getItem(key);
  if (!raw) return fallback;
  try {
    return { ...fallback, ...(JSON.parse(raw) as Partial<T>) };
  } catch {
    return fallback;
  }
}

function removeLegacyAiEditCopy(state: LibraryState): LibraryState {
  const legacyFragments = [
    {
      from: '- DeepSeek 问答、知识点汇总、AI 修改预览后应用',
      to: '- DeepSeek 问答、知识点汇总'
    },
    {
      from: '在编辑器里选中一段文字，再点击右侧的“AI 修改”即可生成替换预览。AI 不会直接写入正文，必须由你确认应用。',
      to: '在编辑区或预览区选中一段文字，再点击上方的“百度”或“Google”即可打开网页搜索。'
    }
  ];

  return {
    ...state,
    notes: state.notes.map((note) => {
      const nextContent = legacyFragments.reduce((content, fragment) => content.replace(fragment.from, fragment.to), note.content);
      return nextContent === note.content ? note : { ...note, content: nextContent, updatedAt: new Date().toISOString() };
    })
  };
}

function loadState(): LibraryState {
  const fallback: LibraryState = {
    notes: initialNotes,
    activeId: initialNotes[0].id,
    customCategories: ['入门', '灵感', '学习', '项目'],
    aiSettings: { apiKey: '', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat' },
    aiMessages: [],
    editHistory: {}
  };
  const raw = localStorage.getItem(STORE_KEY);
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw) as LibraryState;
    return removeLegacyAiEditCopy({ ...fallback, ...parsed });
  } catch {
    return fallback;
  }
}

function saveState(state: LibraryState) {
  localStorage.setItem(STORE_KEY, JSON.stringify({ ...state, notes: state.notes.map((note) => ({ ...note, content: note.content.slice(0, 30000) })) }));
}

function saveLayout(layout: LayoutState) {
  localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout));
}

function openAppDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(DB_STORE)) db.createObjectStore(DB_STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function saveStateLarge(state: LibraryState) {
  const db = await openAppDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(DB_STORE, 'readwrite');
    tx.objectStore(DB_STORE).put(state, STORE_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

async function loadStateLarge(): Promise<LibraryState | null> {
  const db = await openAppDb();
  const value = await new Promise<LibraryState | null>((resolve, reject) => {
    const tx = db.transaction(DB_STORE, 'readonly');
    const request = tx.objectStore(DB_STORE).get(STORE_KEY);
    request.onsuccess = () => resolve((request.result as LibraryState | undefined) || null);
    request.onerror = () => reject(request.error);
  });
  db.close();
  return value ? removeLegacyAiEditCopy(value) : null;
}

function fileBaseName(file: File) {
  return file.name.replace(/\.[^.]+$/, '');
}

function extOf(file: File) {
  return file.name.split('.').pop()?.toLowerCase() || '';
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

type PdfTextLike = {
  str?: string;
  transform?: number[];
  width?: number;
};

function normalizePdfText(text: string) {
  return text
    .replace(/\u0000/g, '')
    .replace(/\s+([，。！？；：、）】》])/g, '$1')
    .replace(/([（【《])\s+/g, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function looksGarbled(text: string) {
  if (!text) return false;
  const suspiciousMatches = text.match(/�|锛|銆|绗|涓|鏄|鐨|鍙|瀵|搴|佸|冪|€|‰|㌀|㔀|㘀/g) || [];
  const cidMatches = text.match(/\(cid:\d+\)/g) || [];
  return suspiciousMatches.length + cidMatches.length > Math.max(8, text.length * 0.08);
}

function extractPdfTextByLines(items: PdfTextLike[]) {
  const rows: Array<{ y: number; items: Array<{ x: number; text: string }> }> = [];

  for (const item of items) {
    const text = normalizePdfText(item.str || '');
    if (!text) continue;
    const transform = item.transform || [1, 0, 0, 1, 0, 0];
    const x = transform[4] || 0;
    const y = transform[5] || 0;
    const row = rows.find((candidate) => Math.abs(candidate.y - y) < 4);
    if (row) row.items.push({ x, text });
    else rows.push({ y, items: [{ x, text }] });
  }

  return rows
    .sort((a, b) => b.y - a.y)
    .map((row) =>
      row.items
        .sort((a, b) => a.x - b.x)
        .map((item) => item.text)
        .join(' ')
    )
    .map(normalizePdfText)
    .filter(Boolean)
    .join('\n');
}

async function extractPdfReadableText(file: File): Promise<{ text: string; pages: number; garbledPages: number }> {
  const buffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({
    data: buffer.slice(0),
    useSystemFonts: true,
    disableFontFace: false
  }).promise;
  const parts: string[] = [];
  let garbledPages = 0;

  for (let pageNo = 1; pageNo <= pdf.numPages; pageNo += 1) {
    const page = await pdf.getPage(pageNo);
    const textContent = await page.getTextContent();
    const text = extractPdfTextByLines(textContent.items as PdfTextLike[]);
    if (looksGarbled(text)) garbledPages += 1;
    parts.push(`[[第 ${pageNo} 页]]\n${text || '[本页没有可复制文本]'}`);
  }

  return { text: parts.join('\n\n').trim(), pages: pdf.numPages, garbledPages };
}

function splitTextForAi(text: string, maxChars = 11000) {
  const chunks: string[] = [];
  let current = '';
  for (const block of text.split(/\n{2,}/)) {
    if ((current + '\n\n' + block).length > maxChars && current) {
      chunks.push(current);
      current = block;
    } else {
      current = current ? `${current}\n\n${block}` : block;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

function limitMarkdownHeadings(markdown: string) {
  return markdown.replace(/^#{4,6}\s+/gm, '### ');
}

async function deepSeekChat(settings: AiSettings, messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>) {
  if (!window.notesDesktop?.deepseekChat) {
    throw new Error('请通过 Electron 桌面模式运行，AI PDF 讲义生成需要主进程代理请求。');
  }
  if (!settings.apiKey.trim()) {
    throw new Error('请先在右侧设置中填写 DeepSeek API Key，再导入 PDF 生成讲义。');
  }
  const response = await window.notesDesktop.deepseekChat({ ...settings, messages, temperature: 0.25 });
  return response.choices?.[0]?.message?.content?.trim() || '';
}

async function importPdfAsAiLecture(file: File, settings: AiSettings, onProgress: (message: string) => void): Promise<string> {
  onProgress('正在读取 PDF 文本层...');
  const extracted = await extractPdfReadableText(file);
  const plainLength = stripMd(extracted.text).length;
  if (plainLength < 300) {
    throw new Error('这个 PDF 可读取文本太少，可能是扫描件或图片型 PDF。当前版本需要先做 OCR 后才能生成详细讲义。');
  }
  if (extracted.garbledPages > Math.max(2, extracted.pages * 0.35)) {
    throw new Error('这个 PDF 的文本层疑似大量乱码。当前版本需要 OCR 或更可靠的 PDF 文本层后才能生成讲义。');
  }

  const chunks = splitTextForAi(extracted.text);
  const chunkNotes: string[] = [];
  for (let index = 0; index < chunks.length; index += 1) {
    onProgress(`AI 正在阅读 PDF：第 ${index + 1}/${chunks.length} 段...`);
    const note = await deepSeekChat(settings, [
      {
        role: 'system',
        content:
          '你是严谨的中文课程讲义整理助手。根据用户提供的 PDF 片段生成详细学习笔记。不要编造片段中没有的信息。保留页码线索。输出 Markdown。可以使用 Markdown 表格、编号列表、引用块和清晰的小标题。标题最多使用三级：#、##、###，绝对不要输出 #### 或更深层级标题。不要制作思维导图。'
      },
      {
        role: 'user',
        content: `文件名：${file.name}\n这是 PDF 的第 ${index + 1}/${chunks.length} 个片段。请提取本片段的完整知识点，写成详细 Markdown 讲义草稿。\n\n格式要求：\n1. 使用 Markdown 标题、列表、引用块和表格。\n2. 标题最多三级：#、##、###，不要出现 ####、#####、######。\n3. 内容要详细，不要只做摘要。\n4. 可以加入 Markdown 表格来对比概念、流程、重点、易错点。\n5. 不要制作思维导图。\n6. 包含概念定义、机制过程、重点结论、易混点和页码依据。\n\nPDF 片段：\n${chunks[index]}`
      }
    ]);
    chunkNotes.push(note);
  }

  onProgress('AI 正在合并讲义...');
  const merged = await deepSeekChat(settings, [
    {
      role: 'system',
      content:
        '你是资深中文教师和教材编辑。把多个 PDF 片段笔记整合成一份完整、详细、层级清晰的 Markdown 讲义。可以使用 Markdown 表格和结构化列表。标题最多使用三级：#、##、###，绝对不要输出 #### 或更深层级标题。不要包含图片，不要制作思维导图，不要省略重要知识点。'
    },
    {
      role: 'user',
      content: `请将以下片段讲义整合为最终讲义。\n\n硬性格式要求：\n1. 输出 Markdown。\n2. 使用清晰标题层级、编号列表、引用块和 Markdown 表格。\n3. 标题最多三级：#、##、###，不要出现 ####、#####、######。\n4. 可以使用表格来整理概念对比、流程步骤、重点难点、易错点。\n5. 不要制作思维导图。\n6. 内容必须非常详细，适合直接阅读学习。\n7. 包含：学习目标、整体框架、详细知识点、关键概念解释、过程/机制、重点难点、易错点、复习提纲、思考题。\n8. 保留必要页码依据。\n9. 不要包含图片。\n\n原文件名：${fileBaseName(file)}\nPDF 页数：${extracted.pages}\n\n片段讲义：\n${chunkNotes.map((note, index) => `\n\n---\n\n## 片段 ${index + 1}\n${limitMarkdownHeadings(note)}`).join('')}`
    }
  ]);

  return limitMarkdownHeadings(`# ${fileBaseName(file)} 详细讲义\n\n> 来源：${file.name}\n> 生成方式：AI 阅读 PDF 文本层后整理为 Markdown 讲义，不包含图片。\n> PDF 页数：${extracted.pages}\n\n${merged}`);
}

async function importDocx(file: File): Promise<string> {
  const arrayBuffer = await file.arrayBuffer();
  const result = await mammoth.convertToHtml(
    { arrayBuffer },
    {
      convertImage: mammoth.images.imgElement(async (image) => {
        const base64 = await image.readAsBase64String();
        return { src: `data:${image.contentType};base64,${base64}` };
      })
    }
  );
  return `# ${fileBaseName(file)}\n\n> 来源：${file.name}\n\n${turndown.turndown(result.value)}`;
}

async function importPptx(file: File): Promise<string> {
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const mediaEntries = Object.entries(zip.files).filter(([name]) => name.startsWith('ppt/media/'));
  const mediaMap = new Map<string, string>();
  for (const [name, entry] of mediaEntries) {
    mediaMap.set(name.replace(/^ppt\//, '../'), await blobToDataUrl(await entry.async('blob')));
  }

  const slideNames = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    .sort((a, b) => Number(a.match(/slide(\d+)/)?.[1]) - Number(b.match(/slide(\d+)/)?.[1]));

  const parser = new DOMParser();
  const parts = [`# ${fileBaseName(file)}`, '', `> 来源：${file.name}`, ''];

  for (const slideName of slideNames) {
    const slideNumber = slideName.match(/slide(\d+)/)?.[1] || '';
    const xml = await zip.files[slideName].async('text');
    const doc = parser.parseFromString(xml, 'application/xml');
    const texts = Array.from(doc.getElementsByTagName('a:t')).map((node) => node.textContent || '');
    parts.push(`## 幻灯片 ${slideNumber}`, '', texts.join('\n\n') || '_这一页没有可提取文本。_', '');

    const relFile = zip.files[slideName.replace('slides/', 'slides/_rels/') + '.rels'];
    if (relFile) {
      const relDoc = parser.parseFromString(await relFile.async('text'), 'application/xml');
      Array.from(relDoc.getElementsByTagName('Relationship')).forEach((rel, index) => {
        const dataUrl = mediaMap.get(rel.getAttribute('Target') || '');
        if (dataUrl) parts.push(`![幻灯片 ${slideNumber} 图片 ${index + 1}](${dataUrl})`, '');
      });
    }
  }

  return parts.join('\n');
}

async function extractDocxReadableText(file: File) {
  const arrayBuffer = await file.arrayBuffer();
  const result = await mammoth.extractRawText({ arrayBuffer });
  const text = result.value.replace(/\n{3,}/g, '\n\n').trim();
  if (text.length < 100) {
    const html = await mammoth.convertToHtml({ arrayBuffer });
    return turndown.turndown(html.value).trim();
  }
  return text;
}

async function extractPptxReadableText(file: File) {
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const slideNames = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    .sort((a, b) => Number(a.match(/slide(\d+)/)?.[1]) - Number(b.match(/slide(\d+)/)?.[1]));
  const parser = new DOMParser();
  const parts: string[] = [];

  for (const slideName of slideNames) {
    const slideNumber = slideName.match(/slide(\d+)/)?.[1] || '';
    const xml = await zip.files[slideName].async('text');
    const doc = parser.parseFromString(xml, 'application/xml');
    const texts = Array.from(doc.getElementsByTagName('a:t'))
      .map((node) => node.textContent?.trim() || '')
      .filter(Boolean);
    parts.push(`[[幻灯片 ${slideNumber}]]\n${texts.join('\n') || '[本页没有可提取文本]'}`);
  }

  return parts.join('\n\n').trim();
}

async function importTextAsAiLecture(
  file: File,
  sourceType: 'Word' | 'PPT',
  rawText: string,
  settings: AiSettings,
  onProgress: (message: string) => void
) {
  const plainLength = stripMd(rawText).length;
  if (plainLength < 200) {
    throw new Error(`${sourceType} 文档可读取文本太少，无法生成可靠讲义。`);
  }

  const chunks = splitTextForAi(rawText);
  const chunkNotes: string[] = [];
  for (let index = 0; index < chunks.length; index += 1) {
    onProgress(`AI 正在分析 ${sourceType}：第 ${index + 1}/${chunks.length} 段...`);
    const note = await deepSeekChat(settings, [
      {
        role: 'system',
        content:
          `你是严谨的中文课程讲义整理助手。根据用户提供的 ${sourceType} 文档片段生成详细学习笔记。不要编造片段中没有的信息。输出 Markdown。可以使用 Markdown 表格、编号列表、引用块和清晰的小标题。标题最多使用三级：#、##、###，绝对不要输出 #### 或更深层级标题。不要制作思维导图。`
      },
      {
        role: 'user',
        content: `文件名：${file.name}\n这是 ${sourceType} 文档的第 ${index + 1}/${chunks.length} 个片段。请提取本片段的完整知识点，写成详细 Markdown 讲义草稿。\n\n格式要求：\n1. 使用 Markdown 标题、列表、引用块和表格。\n2. 标题最多三级：#、##、###，不要出现 ####、#####、######。\n3. 内容要详细，不要只做摘要。\n4. 可以加入 Markdown 表格来整理概念、流程、重点、易错点。\n5. 不要制作思维导图。\n\n文档片段：\n${chunks[index]}`
      }
    ]);
    chunkNotes.push(limitMarkdownHeadings(note));
  }

  onProgress(`AI 正在合并 ${sourceType} 讲义...`);
  const merged = await deepSeekChat(settings, [
    {
      role: 'system',
      content:
        `你是资深中文教师和教材编辑。把多个 ${sourceType} 片段笔记整合成一份完整、详细、层级清晰的 Markdown 讲义。可以使用 Markdown 表格和结构化列表。标题最多使用三级：#、##、###，绝对不要输出 #### 或更深层级标题。不要包含图片，不要制作思维导图，不要省略重要知识点。`
    },
    {
      role: 'user',
      content: `请将以下片段讲义整合为最终讲义。\n\n硬性格式要求：\n1. 输出 Markdown。\n2. 使用清晰标题层级、编号列表、引用块和 Markdown 表格。\n3. 标题最多三级：#、##、###，不要出现 ####、#####、######。\n4. 可以使用表格来整理概念对比、流程步骤、重点难点、易错点。\n5. 不要制作思维导图。\n6. 内容必须非常详细，适合直接阅读学习。\n7. 包含：学习目标、整体框架、详细知识点、关键概念解释、过程/机制、重点难点、易错点、复习提纲、思考题。\n8. 不要包含图片。\n\n原文件名：${fileBaseName(file)}\n来源类型：${sourceType}\n\n片段讲义：\n${chunkNotes.map((note, index) => `\n\n---\n\n## 片段 ${index + 1}\n${note}`).join('')}`
    }
  ]);

  return limitMarkdownHeadings(`# ${fileBaseName(file)} 详细讲义\n\n> 来源：${file.name}\n> 生成方式：AI 阅读 ${sourceType} 文档文本后整理为 Markdown 讲义，不包含图片。\n\n${merged}`);
}

async function importDocument(file: File): Promise<string> {
  const ext = extOf(file);
  if (ext === 'docx') return importDocx(file);
  if (ext === 'pptx') return importPptx(file);
  if (ext === 'md' || ext === 'txt') return `# ${fileBaseName(file)}\n\n${await file.text()}`;
  throw new Error('目前支持 PDF、DOCX、PPTX、MD 和 TXT。');
}

function extractLinks(content: string) {
  return Array.from(content.matchAll(/\[\[([^\]]+)\]\]/g)).map((match) => match[1].trim());
}

function stripMd(md: string) {
  return md
    .replace(/!\[[^\]]*]\([^)]+\)/g, '')
    .replace(/\[([^\]]+)]\([^)]+\)/g, '$1')
    .replace(/[#>*_`~-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function renderMarkdown(md: string) {
  const escapeHtml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const inline = (value: string) =>
    escapeHtml(value)
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/!\[([^\]]*)]\(([^)]+)\)/g, '<img alt="$1" src="$2" />')
      .replace(/\[\[([^\]]+)]]/g, '<span class="wikilink">$1</span>');

  const lines = md.split('\n');
  const html: string[] = [];
  let paragraph: string[] = [];

  const flushParagraph = () => {
    if (!paragraph.length) return;
    html.push(`<p>${paragraph.map(inline).join('<br />')}</p>`);
    paragraph = [];
  };

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const next = lines[index + 1] || '';

    if (!line.trim()) {
      flushParagraph();
      continue;
    }

    if (/^#{1,3}\s+/.test(line)) {
      flushParagraph();
      const level = line.match(/^#+/)?.[0].length || 1;
      html.push(`<h${level}>${inline(line.replace(/^#{1,3}\s+/, ''))}</h${level}>`);
      continue;
    }

    if (/^\|.+\|$/.test(line.trim()) && /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?$/.test(next.trim())) {
      flushParagraph();
      const headers = line
        .trim()
        .replace(/^\||\|$/g, '')
        .split('|')
        .map((cell) => cell.trim());
      index += 2;
      const rows: string[][] = [];
      while (index < lines.length && /^\|.+\|$/.test(lines[index].trim())) {
        rows.push(
          lines[index]
            .trim()
            .replace(/^\||\|$/g, '')
            .split('|')
            .map((cell) => cell.trim())
        );
        index += 1;
      }
      index -= 1;
      html.push(
        `<table><thead><tr>${headers.map((cell) => `<th>${inline(cell)}</th>`).join('')}</tr></thead><tbody>${rows
          .map((row) => `<tr>${row.map((cell) => `<td>${inline(cell)}</td>`).join('')}</tr>`)
          .join('')}</tbody></table>`
      );
      continue;
    }

    paragraph.push(line);
  }

  flushParagraph();
  return html.join('');
}

function App() {
  const [state, setState] = useState<LibraryState>(() => loadState());
  const [layout, setLayout] = useState<LayoutState>(() => ({ ...defaultLayout, ...loadJson<Partial<LayoutState>>(LAYOUT_KEY, defaultLayout) }));
  const [query, setQuery] = useState('');
  const [activeTag, setActiveTag] = useState('');
  const [rightTab, setRightTab] = useState<'ai' | 'summary' | 'links' | 'settings'>('ai');
  const [aiInput, setAiInput] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [showCategoryInput, setShowCategoryInput] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const categoryInputRef = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState('');
  const statusTimer = useRef<ReturnType<typeof setTimeout>>(null);
  const showStatus = (msg: string, duration = 3000) => {
    if (statusTimer.current) clearTimeout(statusTimer.current);
    setStatus(msg);
    if (duration > 0) {
      statusTimer.current = setTimeout(() => setStatus(''), duration);
    }
  };
  const [selection, setSelection] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const workspaceRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const previewSelectionRef = useRef('');
  const largeStateLoadedRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    loadStateLarge()
      .then((largeState) => {
        if (!cancelled && largeState) setState((prev) => ({ ...prev, ...largeState }));
      })
      .catch(() => {
        showStatus('大容量本地库加载失败，已使用轻量缓存。');
      })
      .finally(() => {
        largeStateLoadedRef.current = true;
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!largeStateLoadedRef.current) return;
    try {
      saveState(state);
    } catch {
      // IndexedDB below is the source of truth for large imported documents.
    }
    saveStateLarge(state).catch(() => showStatus('本地大容量保存失败，请减少超大图片或重启应用后重试。'));
  }, [state]);
  useEffect(() => saveLayout(layout), [layout]);
  useEffect(() => {
    function onPreviewWheel(event: WheelEvent) {
      const target = event.target instanceof Element ? event.target.closest<HTMLElement>('.preview-scroll') : null;
      if (!target) return;

      const canScrollY = target.scrollHeight > target.clientHeight;
      if (!canScrollY) return;

      target.scrollTop += event.deltaY;
      event.preventDefault();
      event.stopPropagation();
    }

    document.addEventListener('wheel', onPreviewWheel, { capture: true, passive: false });
    return () => document.removeEventListener('wheel', onPreviewWheel, { capture: true });
  }, []);
  const activeNote = state.notes.find((note) => note.id === state.activeId) || state.notes[0];
  const allTags = useMemo(() => Array.from(new Set(state.notes.flatMap((note) => note.tags))).sort(), [state.notes]);
  const categories = useMemo(() => {
    const fromNotes = state.notes.map((note) => note.category || '未分类');
    return Array.from(new Set([...(state.customCategories || []), ...fromNotes]));
  }, [state.notes, state.customCategories]);
  const searchResults = useMemo(() => {
    const q = query.trim().toLowerCase();
    return state.notes
      .filter((note) => (activeTag ? note.tags.includes(activeTag) : true))
      .filter((note) => !q || [note.title, note.category, note.tags.join(' '), stripMd(note.content)].join(' ').toLowerCase().includes(q))
      .sort((a, b) => Number(b.favorite) - Number(a.favorite) || b.updatedAt.localeCompare(a.updatedAt));
  }, [activeTag, query, state.notes]);
  const backlinks = useMemo(
    () => state.notes.filter((note) => activeNote && note.id !== activeNote.id && extractLinks(note.content).includes(activeNote.title)),
    [activeNote, state.notes]
  );
  const shellColumns = useMemo(
    () =>
      [
        layout.leftVisible ? `${layout.leftWidth}px` : null,
        layout.leftVisible ? '8px' : null,
        layout.libraryVisible ? `${layout.libraryWidth}px` : null,
        layout.libraryVisible ? '8px' : null,
        'minmax(420px, 1fr)',
        layout.rightVisible ? '8px' : null,
        layout.rightVisible ? `${layout.rightWidth}px` : null
      ]
        .filter(Boolean)
        .join(' '),
    [layout]
  );

  function patchLayout(patch: Partial<LayoutState>) {
    setLayout((prev) => ({ ...prev, ...patch }));
  }

  function toggleEditorVisible() {
    patchLayout(layout.editorVisible ? { editorVisible: false, previewVisible: true } : { editorVisible: true });
  }

  function togglePreviewVisible() {
    patchLayout(layout.previewVisible ? { previewVisible: false, editorVisible: true } : { previewVisible: true });
  }

  function patchNote(id: string, patch: Partial<Note>) {
    setState((prev) => ({
      ...prev,
      notes: prev.notes.map((note) => (note.id === id ? { ...note, ...patch, updatedAt: new Date().toISOString() } : note))
    }));
  }

  function startShellResize(target: 'leftWidth' | 'libraryWidth' | 'rightWidth', event: React.PointerEvent<HTMLDivElement>) {
    event.preventDefault();
    const startX = event.clientX;
    const startValue = layout[target];
    const direction = target === 'rightWidth' ? -1 : 1;
    document.body.classList.add('is-resizing');

    function onMove(moveEvent: PointerEvent) {
      const delta = (moveEvent.clientX - startX) * direction;
      setLayout((prev) => ({ ...prev, [target]: clamp(startValue + delta, 180, 560) }));
    }

    function onUp() {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      document.body.classList.remove('is-resizing');
    }

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  function startWorkspaceResize(event: React.PointerEvent<HTMLDivElement>) {
    event.preventDefault();
    const bounds = workspaceRef.current?.getBoundingClientRect();
    if (!bounds) return;
    const left = bounds.left;
    const width = bounds.width;
    document.body.classList.add('is-resizing');

    function onMove(moveEvent: PointerEvent) {
      patchLayout({ editorRatio: clamp((moveEvent.clientX - left) / width, 0.24, 0.76) });
    }

    function onUp() {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      document.body.classList.remove('is-resizing');
    }

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  function createNote() {
    const now = new Date().toISOString();
    const note: Note = {
      id: crypto.randomUUID(),
      title: '未命名笔记',
      content: '# 未命名笔记\n\n',
      category: '灵感',
      tags: [],
      favorite: false,
      createdAt: now,
      updatedAt: now
    };
    setState((prev) => ({ ...prev, notes: [note, ...prev.notes], activeId: note.id }));
  }

  function deleteActiveNote() {
    if (!activeNote) return;
    const ok = window.confirm(`确定删除当前笔记「${activeNote.title}」吗？此操作只删除这一篇笔记。`);
    if (!ok) return;
    setState((prev) => {
      const nextNotes = prev.notes.filter((note) => note.id !== activeNote.id);
      const nextActive = nextNotes[0]?.id;
      return {
        ...prev,
        notes: nextNotes,
        activeId: nextActive,
        editHistory: Object.fromEntries(Object.entries(prev.editHistory).filter(([noteId]) => noteId !== activeNote.id))
      };
    });
    showStatus('已删除当前笔记。');
  }

  function toggleCategoryInput() {
    setShowCategoryInput((prev) => !prev);
    setNewCategoryName('');
    setTimeout(() => categoryInputRef.current?.focus(), 50);
  }

  function confirmAddCategory() {
    const trimmed = newCategoryName.trim();
    if (!trimmed) {
      setShowCategoryInput(false);
      return;
    }
    if (categories.includes(trimmed)) {
      showStatus(`分类「${trimmed}」已存在。`);
      return;
    }
    setState((prev) => ({
      ...prev,
      customCategories: [...(prev.customCategories || []), trimmed]
    }));
    showStatus(`已添加分类「${trimmed}」。`);
    setNewCategoryName('');
    setShowCategoryInput(false);
  }

  function deleteCategory(cat: string) {
    setState((prev) => ({
      ...prev,
      customCategories: (prev.customCategories || []).filter((c) => c !== cat),
      notes: prev.notes.map((n) => (n.category === cat ? { ...n, category: '未分类', updatedAt: new Date().toISOString() } : n))
    }));
    showStatus(`已删除分类「${cat}」，相关笔记已归入"未分类"。`);
  }

  async function onImport(files: FileList | null) {
    if (!files?.length) return;
    showStatus('正在导入文档...');
    try {
      const imported: Note[] = [];
      for (const file of Array.from(files)) {
        const ext = extOf(file);
        const now = new Date().toISOString();
        const content =
          ext === 'pdf'
            ? await importPdfAsAiLecture(file, state.aiSettings, (message) => showStatus(message))
            : ext === 'docx'
              ? await importTextAsAiLecture(file, 'Word', await extractDocxReadableText(file), state.aiSettings, (message) => showStatus(message))
              : ext === 'pptx'
                ? await importTextAsAiLecture(file, 'PPT', await extractPptxReadableText(file), state.aiSettings, (message) => showStatus(message))
            : await importDocument(file);
        imported.push({
          id: crypto.randomUUID(),
          title: fileBaseName(file),
          content,
          category: ext.toUpperCase(),
          tags: ext === 'pdf' ? ['AI讲义', 'pdf'] : ['导入', ext],
          favorite: false,
          createdAt: now,
          updatedAt: now,
          source: file.name
        });
      }
      setState((prev) => ({ ...prev, notes: [...imported, ...prev.notes], activeId: imported[0].id }));
      showStatus(`已导入 ${imported.length} 个文档。`);
    } catch (error) {
      showStatus(error instanceof Error ? error.message : '导入失败。');
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  async function callAi(messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>) {
    if (!window.notesDesktop?.deepseekChat) throw new Error('请通过 Electron 桌面模式运行，AI 功能需要主进程代理请求。');
    const response = await window.notesDesktop.deepseekChat({ ...state.aiSettings, messages });
    return response.choices?.[0]?.message?.content || 'AI 没有返回内容。';
  }

  function contextForQuestion(question: string) {
    const q = question.toLowerCase();
    const related = state.notes
      .filter((note) => note.id !== activeNote.id && [note.title, note.tags.join(' '), note.content].join(' ').toLowerCase().includes(q))
      .slice(0, 5);
    const sources = [activeNote, ...related].filter(Boolean);
    const context = sources
      .map((note) => `## ${note.title}\n分类：${note.category}\n标签：${note.tags.join(', ')}\n${stripMd(note.content).slice(0, 2200)}`)
      .join('\n\n---\n\n');
    return { context, sources: sources.map((note) => note.title) };
  }

  async function askAi(questionOverride?: string) {
    const question = (questionOverride || aiInput).trim();
    if (!question || !activeNote) return;
    setAiBusy(true);
    if (!questionOverride) setAiInput('');
    setState((prev) => ({ ...prev, aiMessages: [...prev.aiMessages, { id: crypto.randomUUID(), role: 'user', content: question }] }));
    try {
      const { context, sources } = contextForQuestion(question);
      const answer = await callAi([
        { role: 'system', content: '你是本地知识库笔记助手。只能基于用户提供的笔记上下文回答；如果上下文不足，说明缺口。回答中文，给出引用来源标题。' },
        { role: 'user', content: `问题：${question}\n\n笔记上下文：\n${context}` }
      ]);
      setState((prev) => ({ ...prev, aiMessages: [...prev.aiMessages, { id: crypto.randomUUID(), role: 'assistant', content: answer, sources }] }));
    } catch (error) {
      showStatus(error instanceof Error ? error.message : 'AI 问答失败。');
    } finally {
      setAiBusy(false);
    }
  }

  async function summarizeKnowledge() {
    if (!query.trim()) {
      showStatus('请输入关键词后再汇总。');
      return;
    }
    setAiBusy(true);
    setRightTab('summary');
    try {
      const snippets = searchResults.slice(0, 8).map((note) => ({
        title: note.title,
        category: note.category,
        tags: note.tags,
        links: extractLinks(note.content),
        snippet: stripMd(note.content).slice(0, 1600)
      }));
      const answer = await callAi([
        { role: 'system', content: '你是知识整理助手。基于片段梳理关键词相关知识，输出：共同主题、内容关联、差异点、推荐阅读路径、可继续追问的问题。' },
        { role: 'user', content: `关键词：${query}\n\n片段 JSON：\n${JSON.stringify(snippets, null, 2)}` }
      ]);
      setState((prev) => ({
        ...prev,
        aiMessages: [...prev.aiMessages, { id: crypto.randomUUID(), role: 'assistant', content: `# ${query} 的知识点汇总\n\n${answer}`, sources: snippets.map((item) => item.title) }]
      }));
    } catch (error) {
      showStatus(error instanceof Error ? error.message : '知识点汇总失败。');
    } finally {
      setAiBusy(false);
    }
  }

  function updateSelection() {
    const input = editorRef.current;
    if (!input) return;
    setSelection(input.value.slice(input.selectionStart, input.selectionEnd));
  }

  function scrollPreviewFromWheel(event: React.WheelEvent<HTMLDivElement>) {
    const preview = previewRef.current;
    if (!preview) return;

    const bounds = preview.getBoundingClientRect();
    const isOverPreview =
      event.clientX >= bounds.left &&
      event.clientX <= bounds.right &&
      event.clientY >= bounds.top &&
      event.clientY <= bounds.bottom;
    if (!isOverPreview || preview.scrollHeight <= preview.clientHeight) return;

    preview.scrollTop += event.deltaY;
    preview.scrollLeft += event.deltaX;
    event.preventDefault();
    event.stopPropagation();
  }

  function scrollPreviewDirectly(event: React.WheelEvent<HTMLElement>) {
    const preview = event.currentTarget;
    if (preview.scrollHeight <= preview.clientHeight) return;
    preview.scrollBy({ top: event.deltaY, left: event.deltaX, behavior: 'auto' });
    event.preventDefault();
    event.stopPropagation();
  }

  function scrollAiPanelFromWheel(event: React.WheelEvent<HTMLElement>) {
    if (event.target instanceof Element && event.target.closest('textarea, input')) return;

    const chatLog = event.currentTarget.querySelector<HTMLElement>('.chat-log');
    if (!chatLog || chatLog.scrollHeight <= chatLog.clientHeight) return;

    chatLog.scrollTop += event.deltaY;
    event.preventDefault();
    event.stopPropagation();
  }

  function getCurrentSelection() {
    const input = editorRef.current;
    const editorSelection =
      input && input.selectionStart !== input.selectionEnd ? input.value.slice(input.selectionStart, input.selectionEnd) : '';
    const pageSelection = window.getSelection()?.toString() || '';
    return (pageSelection || previewSelectionRef.current || editorSelection || selection || query).trim();
  }

  function updatePreviewSelection() {
    const selected = window.getSelection()?.toString().trim() || '';
    if (selected) previewSelectionRef.current = selected;
  }

  async function externalSearch(engine: 'baidu' | 'google') {
    const text = getCurrentSelection();
    if (!text.trim()) {
      showStatus('请先选中文本或输入搜索词。');
      return;
    }
    if (window.notesDesktop?.openExternalSearch) await window.notesDesktop.openExternalSearch(engine, text);
    else window.open(engine === 'google' ? `https://www.google.com/search?q=${encodeURIComponent(text)}` : `https://www.baidu.com/s?wd=${encodeURIComponent(text)}`);
  }

  if (!activeNote) return null;

  return (
    <div className="app-shell" style={{ gridTemplateColumns: shellColumns }}>
      <div className="layout-dock" aria-label="工作区开关">
        <button className={layout.leftVisible ? 'active' : ''} onClick={() => patchLayout({ leftVisible: !layout.leftVisible })} title="显示或隐藏左侧导航">
          <Sidebar size={16} /> 导航
        </button>
        <button className={layout.libraryVisible ? 'active' : ''} onClick={() => patchLayout({ libraryVisible: !layout.libraryVisible })} title="显示或隐藏笔记列表">
          <Columns3 size={16} /> 列表
        </button>
        <button className={layout.editorVisible ? 'active' : ''} onClick={toggleEditorVisible} title="显示或隐藏编辑区">
          <PencilLine size={16} /> 编辑
        </button>
        <button className={layout.previewVisible ? 'active' : ''} onClick={togglePreviewVisible} title="显示或隐藏 Markdown 预览">
          <Eye size={16} /> 预览
        </button>
        <button className={layout.rightVisible ? 'active' : ''} onClick={() => patchLayout({ rightVisible: !layout.rightVisible })} title="显示或隐藏 AI 面板">
          <PanelRightOpen size={16} /> AI
        </button>
      </div>

      {layout.leftVisible && (
        <aside className="left-rail">
          <div className="brand">
            <img className="sigil" src="/icons/app-logo-64.png" alt="" />
            <div>
              <strong>Ember note</strong>
              <span>Local AI Notes</span>
            </div>
          </div>

          <button className="primary-action" onClick={createNote}>
            <FilePlus2 size={18} /> 新建笔记
          </button>
          <button className="ghost-action" onClick={() => fileRef.current?.click()}>
            <BookOpen size={18} /> 导入 PDF / Word / PPT
          </button>
          <input ref={fileRef} className="hidden" type="file" multiple accept=".pdf,.docx,.pptx,.md,.txt" onChange={(event) => onImport(event.target.files)} />

          <div className="search-box">
            <Search size={17} />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索关键词、标签、正文" />
          </div>

          <section className="rail-section">
            <header>
              <Folder size={15} /> 分类
              <button className="icon-btn" onClick={toggleCategoryInput} title="添加分类">
                <Plus size={14} />
              </button>
            </header>
            {showCategoryInput && (
              <div className="category-add-row">
                <input
                  ref={categoryInputRef}
                  className="category-add-input"
                  value={newCategoryName}
                  onChange={(e) => setNewCategoryName(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') confirmAddCategory(); if (e.key === 'Escape') { setShowCategoryInput(false); setNewCategoryName(''); } }}
                  placeholder="输入分类名称..."
                />
                <button className="icon-btn" onClick={confirmAddCategory} title="确认添加">
                  <Plus size={14} />
                </button>
              </div>
            )}
            {categories.map((category) => (
              <button key={category} className={query === category ? 'nav-chip active' : 'nav-chip'} onClick={() => setQuery((prev) => (prev === category ? '' : category))}>
                {category}
                <span className="nav-chip-right">
                  <span className="nav-chip-count">{state.notes.filter((note) => note.category === category).length}</span>
                  {category !== '未分类' && (
                    <span
                      className="nav-chip-delete"
                      role="button"
                      title={`删除分类「${category}」`}
                      onClick={(e) => { e.stopPropagation(); deleteCategory(category); }}
                    >
                      <X size={12} />
                    </span>
                  )}
                </span>
              </button>
            ))}
          </section>

          <section className="rail-section">
            <header>
              <Tags size={15} /> 标签
            </header>
            <div className="tag-cloud">
              <button className={!activeTag ? 'tag active' : 'tag'} onClick={() => setActiveTag('')}>
                全部
              </button>
              {allTags.map((tag) => (
                <button key={tag} className={activeTag === tag ? 'tag active' : 'tag'} onClick={() => setActiveTag(tag)}>
                  {tag}
                </button>
              ))}
            </div>
          </section>
        </aside>
      )}
      {layout.leftVisible && <div className="column-resizer" onPointerDown={(event) => startShellResize('leftWidth', event)} />}

      {layout.libraryVisible && (
        <main className="library-column">
          <div className="column-title">
            <span>{searchResults.length} 篇笔记</span>
            <button onClick={summarizeKnowledge} disabled={aiBusy || !query.trim()}>
              <Sparkles size={16} /> 知识点汇总
            </button>
          </div>
          <div className="note-list">
            {searchResults.map((note) => (
              <button key={note.id} className={note.id === activeNote.id ? 'note-card active' : 'note-card'} onClick={() => setState((prev) => ({ ...prev, activeId: note.id }))}>
                <strong>{note.title}</strong>
                <span>{stripMd(note.content).slice(0, 100) || '空笔记'}</span>
                <small>
                  {note.category} / {note.tags.join(', ') || '无标签'}
                </small>
              </button>
            ))}
          </div>
        </main>
      )}
      {layout.libraryVisible && <div className="column-resizer" onPointerDown={(event) => startShellResize('libraryWidth', event)} />}

      <section className="editor-pane">
        <header className="editor-topbar">
          <input className="title-input" value={activeNote.title} onChange={(event) => patchNote(activeNote.id, { title: event.target.value })} />
          <div className="editor-actions">
            <button onClick={() => patchNote(activeNote.id, { favorite: !activeNote.favorite })}>{activeNote.favorite ? '已收藏' : '收藏'}</button>
            <button onClick={() => externalSearch('baidu')}>百度</button>
            <button onClick={() => externalSearch('google')}>Google</button>
            <button onClick={() => patchLayout({ editorFontSize: clamp(layout.editorFontSize - 1, 14, 28) })}>A-</button>
            <span className="font-size-readout">{layout.editorFontSize}px</span>
            <button onClick={() => patchLayout({ editorFontSize: clamp(layout.editorFontSize + 1, 14, 28) })}>A+</button>
            <button className="danger-action" onClick={deleteActiveNote}>
              <Trash2 size={15} /> 删除
            </button>
          </div>
        </header>

        <div className="meta-row">
          <label>
            分类
            <select value={activeNote.category} onChange={(event) => patchNote(activeNote.id, { category: event.target.value })}>
              {categories.map((cat) => (
                <option key={cat} value={cat}>{cat}</option>
              ))}
              {!categories.includes(activeNote.category) && (
                <option value={activeNote.category}>{activeNote.category}</option>
              )}
            </select>
          </label>
          <label>
            标签
            <input
              value={activeNote.tags.join(', ')}
              onChange={(event) => patchNote(activeNote.id, { tags: event.target.value.split(',').map((tag) => tag.trim()).filter(Boolean) })}
            />
          </label>
        </div>

        <div
          ref={workspaceRef}
          className={!layout.previewVisible ? 'workspace preview-closed' : !layout.editorVisible ? 'workspace editor-closed' : 'workspace'}
          style={{ gridTemplateColumns: layout.editorVisible && layout.previewVisible ? `minmax(260px, ${layout.editorRatio}fr) 8px minmax(260px, ${1 - layout.editorRatio}fr)` : '1fr' }}
          onWheelCapture={scrollPreviewFromWheel}
        >
          {layout.editorVisible && (
            <textarea
              ref={editorRef}
              value={activeNote.content}
              onChange={(event) => patchNote(activeNote.id, { content: event.target.value })}
              onMouseUp={updateSelection}
              onKeyUp={updateSelection}
              spellCheck={false}
              style={{ fontSize: `${layout.editorFontSize}px` }}
            />
          )}
          {layout.editorVisible && layout.previewVisible && <div className="workspace-resizer" onPointerDown={startWorkspaceResize} />}
          {layout.previewVisible && (
            <div
              ref={previewRef}
              className="preview-scroll"
              tabIndex={0}
              onWheel={scrollPreviewDirectly}
              onPointerUp={updatePreviewSelection}
              onMouseUp={updatePreviewSelection}
              onKeyUp={updatePreviewSelection}
            >
              <article className="preview" dangerouslySetInnerHTML={{ __html: renderMarkdown(activeNote.content) }} />
            </div>
          )}
        </div>
      </section>

      {layout.rightVisible && <div className="column-resizer right-edge" onPointerDown={(event) => startShellResize('rightWidth', event)} />}
      {layout.rightVisible && (
        <aside className="right-panel">
          <div className="tabs">
            <button className={rightTab === 'ai' ? 'active' : ''} onClick={() => setRightTab('ai')} title="AI 问答">
              <MessageSquareText size={17} />
            </button>
            <button className={rightTab === 'summary' ? 'active' : ''} onClick={() => setRightTab('summary')} title="知识汇总">
              <Sparkles size={17} />
            </button>
            <button className={rightTab === 'links' ? 'active' : ''} onClick={() => setRightTab('links')} title="双链">
              <Link2 size={17} />
            </button>
            <button className={rightTab === 'settings' ? 'active' : ''} onClick={() => setRightTab('settings')} title="设置">
              <PanelRightOpen size={17} />
            </button>
          </div>

          {rightTab === 'ai' && (
            <div className="panel-content ai-panel" onWheelCapture={scrollAiPanelFromWheel}>
              <div className="oracle-card">
                <div className="mascot" aria-hidden="true" />
                <div>
                  <strong>Ember 助手</strong>
                  <span>基于当前笔记和相关片段回答问题，帮助梳理知识点。</span>
                </div>
              </div>
              <div className="chat-log">
                {state.aiMessages.slice(-8).map((msg) => (
                  <div key={msg.id} className={`chat ${msg.role}`}>
                    <p>{msg.content}</p>
                    {msg.sources?.length ? <small>来源：{msg.sources.join('、')}</small> : null}
                  </div>
                ))}
              </div>
              <textarea className="ai-input" value={aiInput} onChange={(event) => setAiInput(event.target.value)} placeholder="向知识库提问..." />
              <button className="primary-action" onClick={() => askAi()} disabled={aiBusy || !aiInput.trim()}>
                <Bot size={17} /> {aiBusy ? '思考中...' : '发送问题'}
              </button>
            </div>
          )}

          {rightTab === 'summary' && (
            <div className="panel-content">
              <h3>知识点汇总</h3>
              <p className="muted">输入关键词后点击左侧列表上方的“知识点汇总”。AI 只会收到命中片段、标题、标签和双链。</p>
              {state.aiMessages
                .filter((msg) => msg.content.startsWith('# '))
                .slice(-3)
                .map((msg) => (
                  <article key={msg.id} className="summary-card">
                    <div dangerouslySetInnerHTML={{ __html: renderMarkdown(msg.content) }} />
                  </article>
                ))}
            </div>
          )}

          {rightTab === 'links' && (
            <div className="panel-content">
              <h3>双链与反链</h3>
              <p className="muted">当前笔记提到：{extractLinks(activeNote.content).join('、') || '暂无双链'}</p>
              <div className="link-list">
                {backlinks.map((note) => (
                  <button key={note.id} onClick={() => setState((prev) => ({ ...prev, activeId: note.id }))}>
                    {note.title}
                  </button>
                ))}
                {!backlinks.length && <span>暂无反向链接</span>}
              </div>
            </div>
          )}

          {rightTab === 'settings' && (
            <div className="panel-content settings">
              <h3>DeepSeek 设置</h3>
              <label>
                API Key
                <input type="password" value={state.aiSettings.apiKey} onChange={(event) => setState((prev) => ({ ...prev, aiSettings: { ...prev.aiSettings, apiKey: event.target.value } }))} />
              </label>
              <label>
                Base URL
                <input value={state.aiSettings.baseUrl} onChange={(event) => setState((prev) => ({ ...prev, aiSettings: { ...prev.aiSettings, baseUrl: event.target.value } }))} />
              </label>
              <label>
                模型
                <input value={state.aiSettings.model} onChange={(event) => setState((prev) => ({ ...prev, aiSettings: { ...prev.aiSettings, model: event.target.value } }))} />
              </label>
            </div>
          )}

          {status && <div className="status-line">{status}</div>}
        </aside>
      )}
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
