import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ChatStore } from '../../../../../src/serve/chat-store';
import { PersonalStore } from '../../../../../src/serve/personal-store';

describe('per-chat LRU skill caching', () => {
  it('caps loadedSkills per chat at 3 entries in LRU order', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'devx-skill-cache-'));
    try {
      const store = new ChatStore(tmp);
      const chat = store.createChat({ title: 'Skill LRU Test' });

      expect(store.recordLoadedSkill(chat.id, 'xlsx')).toEqual(['xlsx']);
      expect(store.recordLoadedSkill(chat.id, 'docx')).toEqual(['xlsx', 'docx']);
      expect(store.recordLoadedSkill(chat.id, 'pptx')).toEqual(['xlsx', 'docx', 'pptx']);
      // Re-reading xlsx moves it to the end without duplicating
      expect(store.recordLoadedSkill(chat.id, 'XLSX')).toEqual(['docx', 'pptx', 'XLSX']);
      // Adding a 4th evicts the oldest ('docx')
      expect(store.recordLoadedSkill(chat.id, 'pdf')).toEqual(['pptx', 'XLSX', 'pdf']);

      const reloaded = store.getChatData(chat.id);
      expect(reloaded?.chat.loadedSkills).toEqual(['pptx', 'XLSX', 'pdf']);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('injects loaded skills in full and omits them from Available skills catalog', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'devx-skill-prompt-'));
    try {
      const pStore = new PersonalStore(tmp, new ChatStore(tmp));
      const prompt = pStore.collectSkillsPrompt('сделай график', null, {
        compact: true,
        loadedSkills: ['xlsx'],
      });
      expect(prompt).toContain('Loaded Skill (already active in this chat');
      expect(prompt).toMatch(/### Loaded Skill[^\n]*xlsx/i);
      const availablePart = prompt.split('### Loaded Skill')[0] ?? '';
      expect(availablePart).not.toMatch(/-\s+\*\*xlsx\*\*/i);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
