import type { Locale } from "@zcode/shared";

const enUS: Record<string, string> = {
  "settings.writingAssistSaplingKey": "Sapling API key",
  "settings.writingAssistSaplingKeyDescription":
    "Sentence-level grammar checking through the Sapling Edits API (American English). Stored in the local credential store. With no key, only the offline spell and typo checker runs.",
  "settings.writingAssistSaplingKeyPlaceholder": "Paste your Sapling API key",
  "settings.writingAssistSaplingSave": "Save key",
  "settings.writingAssistSaplingRemove": "Remove key",
  "settings.writingAssistSaplingConfigured": "Key stored — sentence grammar runs through Sapling.",
  "settings.writingAssistSaplingNotConfigured":
    "No key stored — only local spell and typo checks run.",
  "settings.writingAssistSaplingError": "Could not update the Sapling key.",
};

const zhCN: Record<string, string> = {
  "settings.writingAssistSaplingKey": "Sapling API 密钥",
  "settings.writingAssistSaplingKeyDescription":
    "通过 Sapling Edits API 进行句子级语法检查（美式英语）。密钥保存在本机凭据存储中。未设置密钥时只运行离线拼写与错别字检查。",
  "settings.writingAssistSaplingKeyPlaceholder": "粘贴你的 Sapling API 密钥",
  "settings.writingAssistSaplingSave": "保存密钥",
  "settings.writingAssistSaplingRemove": "移除密钥",
  "settings.writingAssistSaplingConfigured": "已保存密钥 — 句子语法由 Sapling 检查。",
  "settings.writingAssistSaplingNotConfigured": "未保存密钥 — 只运行本地拼写与错别字检查。",
  "settings.writingAssistSaplingError": "更新 Sapling 密钥失败。",
};

const jaJP: Record<string, string> = {
  "settings.writingAssistSaplingKey": "Sapling API キー",
  "settings.writingAssistSaplingKeyDescription":
    "Sapling Edits API による文単位の文法チェック（アメリカ英語）。キーはローカルの資格情報ストアに保存されます。キーがない場合はオフラインのスペル・誤字チェックのみ実行します。",
  "settings.writingAssistSaplingKeyPlaceholder": "Sapling API キーを貼り付け",
  "settings.writingAssistSaplingSave": "キーを保存",
  "settings.writingAssistSaplingRemove": "キーを削除",
  "settings.writingAssistSaplingConfigured": "キー保存済み — 文の文法は Sapling でチェックされます。",
  "settings.writingAssistSaplingNotConfigured":
    "キー未保存 — ローカルのスペル・誤字チェックのみ実行します。",
  "settings.writingAssistSaplingError": "Sapling キーを更新できませんでした。",
};

const koKR: Record<string, string> = {
  "settings.writingAssistSaplingKey": "Sapling API 키",
  "settings.writingAssistSaplingKeyDescription":
    "Sapling Edits API로 문장 단위 문법 검사(미국식 영어)를 수행합니다. 키는 로컬 자격 증명 저장소에 보관됩니다. 키가 없으면 오프라인 맞춤법·오타 검사만 실행합니다.",
  "settings.writingAssistSaplingKeyPlaceholder": "Sapling API 키 붙여넣기",
  "settings.writingAssistSaplingSave": "키 저장",
  "settings.writingAssistSaplingRemove": "키 삭제",
  "settings.writingAssistSaplingConfigured": "키 저장됨 — 문장 문법은 Sapling으로 검사합니다.",
  "settings.writingAssistSaplingNotConfigured": "키 없음 — 로컬 맞춤법·오타 검사만 실행합니다.",
  "settings.writingAssistSaplingError": "Sapling 키를 업데이트하지 못했습니다.",
};

const ruRU: Record<string, string> = {
  "settings.writingAssistSaplingKey": "API-ключ Sapling",
  "settings.writingAssistSaplingKeyDescription":
    "Проверка грамматики на уровне предложения через Sapling Edits API (американский английский). Ключ хранится в локальном хранилище учётных данных. Без ключа работает только офлайн-проверка орфографии и опечаток.",
  "settings.writingAssistSaplingKeyPlaceholder": "Вставьте API-ключ Sapling",
  "settings.writingAssistSaplingSave": "Сохранить ключ",
  "settings.writingAssistSaplingRemove": "Удалить ключ",
  "settings.writingAssistSaplingConfigured":
    "Ключ сохранён — грамматика предложений проверяется через Sapling.",
  "settings.writingAssistSaplingNotConfigured":
    "Ключ не сохранён — работает только локальная проверка орфографии и опечаток.",
  "settings.writingAssistSaplingError": "Не удалось обновить ключ Sapling.",
};

export const WRITING_ASSIST_SAPLING_MESSAGES: Record<Locale, Record<string, string>> = {
  "en-US": enUS,
  "zh-CN": zhCN,
  "ja-JP": jaJP,
  "ko-KR": koKR,
  "ru-RU": ruRU,
  "es-ES": enUS,
  "pt-BR": enUS,
  "id-ID": enUS,
  "hi-IN": enUS,
  "tr-TR": enUS,
};
