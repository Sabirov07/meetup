import type { Entries } from "./entry";

/** The AI review page and the proposal cards it is made of. */
export const review = {
  "review.heading": ["AI review", "Проверка ИИ"],
  "review.description": [
    "Nothing here is a commitment yet. Approve a proposal and it becomes a real task; your edits are kept, and a later re-analysis will not overwrite them.",
    "Пока это не обязательства. Примите предложение — и оно станет настоящей задачей; ваши правки сохранятся, и повторный анализ их не перезапишет.",
  ],
  "review.approveSelected": [
    "Approve {count} selected",
    "Принять выбранные: {count}",
  ],
  "review.approving": ["Approving…", "Принимаем…"],
  "review.bulkFailed": ["Bulk approval failed", "Массовое принятие не удалось"],
  "review.created.one": ["{count} task created", "Создана {count} задача"],
  "review.created.few": ["{count} tasks created", "Создано {count} задачи"],
  "review.created.many": ["{count} tasks created", "Создано {count} задач"],
  "review.created.other": ["{count} tasks created", "Создано {count} задачи"],
  "review.someFailed": [
    "{count} could not be approved.",
    "Не удалось принять: {count}.",
  ],
  "review.aiOff.title": [
    "Transcript analysis is switched off",
    "Анализ расшифровок выключен",
  ],
  "review.aiOff.body": [
    "Add {key} to {file} and restart the dev server. Existing proposals below can still be reviewed.",
    "Добавьте {key} в {file} и перезапустите сервер разработки. Уже существующие предложения ниже всё равно можно проверить.",
  ],
  "review.upload.open": ["Upload call recording", "Загрузить запись звонка"],
  "review.upload.openShort": ["Upload call", "Загрузить звонок"],
  "review.upload.notConfigured": [
    "Audio transcription is not set up on the server yet (ELEVENLABS_API_KEY) — see Settings.",
    "Расшифровка аудио ещё не настроена на сервере (ELEVENLABS_API_KEY) — смотрите настройки.",
  ],
  "review.upload.title": ["Analyse a call recording", "Разобрать запись звонка"],
  "review.upload.description": [
    "Upload a recorded call. It is transcribed with speakers labelled, analysed, and the proposed tasks appear on this page for approval.",
    "Загрузите запись звонка. Она будет расшифрована с разметкой спикеров и проанализирована, а предложенные задачи появятся на этой странице для одобрения.",
  ],
  "review.upload.callTitle": ["What was the call about?", "О чём был звонок?"],
  "review.upload.defaultTitle": ["Call · {date}", "Звонок · {date}"],
  "review.upload.iphone": [
    "iPhone call recordings are saved in Notes → “Call Recordings”. Open the recording, tap Share → Save to Files, then pick it here.",
    "Записи звонков на iPhone сохраняются в Заметках → «Записи звонков». Откройте запись, нажмите «Поделиться» → «Сохранить в Файлы» и выберите её здесь.",
  ],
  "review.upload.analysing": ["Analysing the conversation…", "Анализируем разговор…"],
  "review.upload.submit": ["Upload & analyse", "Загрузить и разобрать"],
  "review.upload.done": ["Call analysed", "Звонок разобран"],
  "review.upload.doneDetail": [
    "Proposed tasks, decisions and open questions are below.",
    "Предложенные задачи, решения и открытые вопросы — ниже.",
  ],
  "review.upload.transcribedOnly": ["Call transcribed", "Звонок расшифрован"],
  "review.upload.transcribedOnlyDetail": [
    "Analysis needs ANTHROPIC_API_KEY. The transcript is saved on the meeting.",
    "Для анализа нужен ANTHROPIC_API_KEY. Расшифровка сохранена во встрече.",
  ],
  "review.upload.analysisFailed": [
    "Transcribed, but the analysis failed",
    "Расшифровано, но анализ не удался",
  ],
  "review.upload.openMeeting": ["Open the meeting", "Открыть встречу"],
  "review.empty.title": ["Nothing waiting for review", "Нечего проверять"],
  "review.empty.description": [
    "Upload a call recording, or add a transcript to a meeting. Proposed tasks, decisions and open questions will appear here for you to approve.",
    "Загрузите запись звонка или добавьте расшифровку к встрече. Предложенные задачи, решения и открытые вопросы появятся здесь на ваше одобрение.",
  ],
  "review.empty.action": ["Go to meetings", "Перейти к встречам"],
  "review.sampleTip": [
    "Seeded example content. Not a real transcript analysis.",
    "Демонстрационные данные. Это не анализ настоящей расшифровки.",
  ],
  "review.noDate": ["No date", "Без даты"],
  "review.analysedWith": ["analysed with {model}", "проанализировано моделью {model}"],
  "review.selectAll": ["Select all", "Выбрать все"],
  "review.inProgress": ["Analysis in progress…", "Анализ идёт…"],

  "proposal.select": ["Select {title}", "Выбрать: {title}"],
  "proposal.committedTip": [
    "Someone said in the conversation that they would do this.",
    "В разговоре кто-то сказал, что сделает это.",
  ],
  "proposal.committed": ["Committed to", "Есть обещание"],
  "proposal.inferredTip": [
    "Nobody explicitly accepted this. It was read from context.",
    "Никто прямо этого не брал. Понято из контекста.",
  ],
  "proposal.inferred": ["Inferred task", "Выведенная задача"],
  "proposal.needsDecision": ["Needs a decision", "Нужно решение"],
  "proposal.sampleTip": [
    "Seeded example content, not a real transcript analysis.",
    "Демонстрационные данные, а не анализ настоящей расшифровки.",
  ],
  "proposal.descriptionPlaceholder": ["Description", "Описание"],
  "proposal.noDateMentioned": [
    "No date was mentioned in the conversation.",
    "В разговоре срок не упоминался.",
  ],
  "proposal.waitingOn": ["Waiting on: {titles}", "Ждёт: {titles}"],
  "proposal.waitingOnNote": [
    " — linked automatically if a matching task exists.",
    " — свяжется автоматически, если такая задача найдётся.",
  ],
  "proposal.approve": ["Approve", "Принять"],
  "proposal.approveEdited": ["Approve with my edits", "Принять с моими правками"],
  "proposal.editText": ["Edit text", "Изменить текст"],
  "proposal.doneEditing": ["Done editing", "Готово"],
  "proposal.reject": ["Reject", "Отклонить"],
  "proposal.approveFailed": [
    "Could not approve that task",
    "Не удалось принять задачу",
  ],
  "proposal.rejectFailed": [
    "Could not reject that proposal",
    "Не удалось отклонить предложение",
  ],
  "proposal.rejected": ["Proposal rejected", "Предложение отклонено"],
} satisfies Entries;
