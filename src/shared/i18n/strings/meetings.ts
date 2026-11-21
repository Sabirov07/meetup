import type { Entries } from "./entry";

/** The meetings list, the start dialog, and the manual transcript dialog. */
export const meetings = {
  "meetings.heading": ["Meetings", "Встречи"],
  "meetings.description": [
    "Each conversation, its transcript, and the tasks that came out of it.",
    "Каждый разговор, его расшифровка и задачи, которые из него вышли.",
  ],
  "meetings.empty.title": ["No meetings yet", "Встреч пока нет"],
  "meetings.empty.description": [
    "Start one and it will appear here with its transcript and extracted tasks.",
    "Начните встречу — она появится здесь вместе с расшифровкой и найденными задачами.",
  ],
  "meetings.group.needsAttention": ["Needs attention", "Требует внимания"],
  "meetings.group.upcoming": ["Upcoming", "Предстоящие"],
  "meetings.group.completed": ["Completed", "Завершённые"],

  "meetings.analysisFailed": ["Analysis failed", "Анализ не удался"],
  "meetings.analysisComplete": ["Analysis complete", "Анализ завершён"],
  "meetings.analysisCompleteDetail": [
    "Proposed tasks are ready for review.",
    "Предложенные задачи готовы к проверке.",
  ],
  "meetings.updateFailed": ["Could not update the meeting", "Не удалось обновить встречу"],
  "meetings.deleted": ["Meeting deleted", "Встреча удалена"],
  "meetings.deleteFailed": [
    "Could not delete that meeting",
    "Не удалось удалить встречу",
  ],

  "meetings.sampleData": ["Sample data", "Демо-данные"],
  "meetings.viaGoogleApi": [
    "Created through the Google Meet API",
    "Создано через Google Meet API",
  ],
  "meetings.googleMeet": ["Google Meet", "Google Meet"],
  "meetings.noTranscript": ["No transcript", "Нет расшифровки"],
  "meetings.awaitingReview": ["{count} awaiting review", "ждут проверки: {count}"],
  "meetings.join": ["Join", "Подключиться"],
  "meetings.addTranscript": ["Add transcript", "Добавить расшифровку"],
  "meetings.replaceTranscript": ["Replace transcript", "Заменить расшифровку"],
  "meetings.analyseTip": [
    "Extract tasks, assignees and decisions from the transcript",
    "Извлечь из расшифровки задачи, исполнителей и решения",
  ],
  "meetings.analyseNeedsKey": [
    "Needs ANTHROPIC_API_KEY in .env.local",
    "Нужен ANTHROPIC_API_KEY в .env.local",
  ],
  "meetings.analysing": ["Analysing…", "Анализируем…"],
  "meetings.analyse": ["Analyse", "Анализировать"],
  "meetings.reanalyse": ["Re-analyse", "Проанализировать снова"],
  "meetings.actionsFor": ["Actions for {title}", "Действия: {title}"],
  "meetings.openMeeting": ["Open meeting", "Открыть встречу"],
  "meetings.markInProgress": ["Mark in progress", "Отметить как идущую"],
  "meetings.markEnded": ["Mark as ended", "Отметить как завершённую"],
  "meetings.deleteMeeting": ["Delete meeting", "Удалить встречу"],

  "detail.allMeetings": ["All meetings", "Все встречи"],
  "detail.createdBy": ["created by {name}", "автор: {name}"],
  "detail.joinCall": ["Join call", "Подключиться к звонку"],
  "detail.endMeeting": ["End meeting", "Завершить встречу"],
  "detail.startMeeting": ["Start", "Начать"],
  "detail.failed": ["Failed", "Ошибка"],
  "detail.transcript": ["Transcript", "Расшифровка"],
  "detail.viewTranscript": ["View transcript", "Посмотреть расшифровку"],
  "detail.replace": ["Replace", "Заменить"],
  "detail.fetchFromGoogle": ["Fetch from Google Meet", "Получить из Google Meet"],
  "detail.fetchFromGoogleTip": [
    "Reads the transcript Google Meet produced for this call. Works only if transcription was switched on during the call.",
    "Загружает расшифровку, которую сделал Google Meet. Работает, только если расшифровка была включена во время звонка.",
  ],
  "detail.fetchedFromGoogle": ["Transcript fetched from Google Meet", "Расшифровка получена из Google Meet"],
  "detail.fetchFromGoogleFailed": ["Could not fetch the transcript", "Не удалось получить расшифровку"],
  "detail.loadTranscriptFailed": [
    "Could not load the transcript",
    "Не удалось загрузить расшифровку",
  ],
  "detail.noTranscriptStored": [
    "No transcript has been stored for this meeting.",
    "Для этой встречи расшифровка не сохранена.",
  ],
  "detail.transcriptHelp": [
    "Google Meet only produces a transcript when transcription was switched on during the call and the organiser is on a Google Workspace plan that includes it. You can always paste one in manually instead.",
    "Google Meet создаёт расшифровку только если транскрипция была включена во время звонка, а у организатора есть подходящий план Google Workspace. Расшифровку всегда можно вставить вручную.",
  ],
  "detail.storedAt": [
    "Stored {when}. It is only sent to your browser when you open it.",
    "Сохранено {when}. В браузер она попадает только когда вы её открываете.",
  ],
  "detail.stored": [
    "Stored. It is only sent to your browser when you open it.",
    "Сохранено. В браузер расшифровка попадает только когда вы её открываете.",
  ],
  "detail.analysisHeading": [
    "What the conversation produced",
    "Что дал этот разговор",
  ],
  "detail.summary": ["Summary", "Итог"],
  "detail.decisions": ["Decisions", "Решения"],
  "detail.openQuestions": ["Still unresolved", "Осталось нерешённым"],
  "detail.analysisFailedReason": [
    "No reason was recorded.",
    "Причина не зафиксирована.",
  ],
  "detail.analysisCompleteDetail": [
    "Reload to see the proposed tasks, or open AI review.",
    "Обновите страницу, чтобы увидеть предложенные задачи, или откройте проверку ИИ.",
  ],
  "detail.reviewAction": ["Review", "Проверить"],
  "detail.proposedTasks": ["Proposed tasks", "Предложенные задачи"],
  "detail.notCommitments": [
    "Not commitments until you approve them",
    "Станут обязательствами только после вашего одобрения",
  ],
  "detail.tasksFromMeeting": ["Tasks from this meeting", "Задачи из этой встречи"],
  "detail.noTasks": ["No tasks yet", "Задач пока нет"],
  "detail.noTasksCanAnalyse": [
    "Run the analysis to extract tasks from the transcript.",
    "Запустите анализ, чтобы извлечь задачи из расшифровки.",
  ],
  "detail.noTasksNeedTranscript": [
    "Add a transcript, then run the analysis.",
    "Добавьте расшифровку, затем запустите анализ.",
  ],

  "start.title": ["Start a meeting", "Начать встречу"],
  "start.description": [
    "The call opens in a separate tab so this workspace stays available beside it.",
    "Звонок откроется в отдельной вкладке, чтобы это пространство осталось под рукой.",
  ],
  "start.field.title": ["What is this meeting about?", "О чём эта встреча?"],
  "start.field.titlePlaceholder": ["Weekly build review", "Недельный разбор сборки"],
  "start.untitled": ["Untitled meeting", "Встреча без названия"],
  "start.created": ["Meeting created", "Встреча создана"],
  "start.openingGoogle": [
    "Opening Google Meet in a new tab.",
    "Открываем Google Meet в новой вкладке.",
  ],
  "start.linkHeading": ["Meeting link", "Ссылка на встречу"],
  "start.mode.google": ["Create a Google Meet", "Создать Google Meet"],
  "start.mode.googleReady": [
    "Creates a real meeting space on {account}.",
    "Создаст настоящую встречу в аккаунте {account}.",
  ],
  "start.mode.googleReadyNoAccount": [
    "Creates a real meeting space on your Google account.",
    "Создаст настоящую встречу в вашем аккаунте Google.",
  ],
  "start.mode.googleNeedsConnect": [
    "Connect your Google account in Settings to use this.",
    "Подключите аккаунт Google в настройках, чтобы использовать это.",
  ],
  "start.mode.googleNeedsServer": [
    "Needs Google credentials on the server. See Settings.",
    "Нужны серверные ключи Google. Смотрите настройки.",
  ],
  "start.mode.link": ["Use an existing link", "Использовать готовую ссылку"],
  "start.mode.linkDescription": [
    "Paste a meet.google.com link you already have.",
    "Вставьте ссылку meet.google.com, которая у вас уже есть.",
  ],
  "start.mode.linkPlaceholder": [
    "https://meet.google.com/abc-defg-hij",
    "https://meet.google.com/abc-defg-hij",
  ],
  "start.mode.linkLabel": ["Google Meet link", "Ссылка на Google Meet"],
  "start.mode.linkHelp": [
    "Open Google Meet to create one, then paste it here",
    "Создайте встречу в Google Meet и вставьте ссылку сюда",
  ],
  "start.mode.none": ["No link yet", "Пока без ссылки"],
  "start.mode.noneDescription": [
    "Just record the meeting now and add a transcript afterwards.",
    "Просто зафиксируйте встречу, а расшифровку добавьте позже.",
  ],
  "start.participants": ["Participants", "Участники"],
  "start.submitRecord": ["Create record", "Создать запись"],
  "start.submitOpen": ["Create & open", "Создать и открыть"],

  "transcript.title": ["Add a transcript", "Добавить расшифровку"],
  "transcript.description": [
    "Paste the conversation for “{title}”. It is stored as a manual transcript, separate from anything retrieved from Google.",
    "Вставьте разговор для «{title}». Он сохранится как ручная расшифровка, отдельно от того, что получено из Google.",
  ],
  "transcript.formatHint": [
    "Assignee detection works from speaker labels, so keep the {format} format if you can. One turn per line.",
    "Исполнители определяются по именам говорящих, поэтому по возможности держите формат {format}. Одна реплика на строку.",
  ],
  "transcript.formatExample": ["Name: what they said", "Имя: что сказали"],
  "transcript.placeholder": [
    "Maya Chen: Where did the auth work land?\nAlex Morgan: Sessions are done, reset is blocked on the email account.",
    "Майя Чен: Чем закончилась работа над авторизацией?\nАлекс Морган: Сессии готовы, сброс пароля заблокирован почтовым аккаунтом.",
  ],
  "transcript.nothingPasted": ["Nothing pasted yet", "Пока ничего не вставлено"],
  "transcript.stats": [
    "{lines} · {characters} characters",
    "{lines} · символов: {characters}",
  ],
  "transcript.lines.one": ["{count} line", "{count} строка"],
  "transcript.lines.few": ["{count} lines", "{count} строки"],
  "transcript.lines.many": ["{count} lines", "{count} строк"],
  "transcript.lines.other": ["{count} lines", "{count} строки"],
  "transcript.saved": ["Transcript saved", "Расшифровка сохранена"],
  "transcript.savedDetail": [
    "You can run the analysis now.",
    "Теперь можно запустить анализ.",
  ],
  "transcript.saveFailed": [
    "Could not save the transcript",
    "Не удалось сохранить расшифровку",
  ],
  "transcript.submit": ["Save transcript", "Сохранить расшифровку"],
  "audio.open": ["Upload recording", "Загрузить запись"],
  "audio.openTip": [
    "Upload a call recording (phone, WhatsApp, Telegram, Meet). It is transcribed with speaker labels — Russian included.",
    "Загрузите запись звонка (телефон, WhatsApp, Telegram, Meet). Она будет расшифрована с разделением по спикерам — в том числе на русском.",
  ],
  "audio.notConfiguredTip": [
    "Audio transcription is not set up on the server yet — see Settings.",
    "Расшифровка аудио ещё не настроена на сервере — смотрите настройки.",
  ],
  "audio.title": ["Transcribe a recording", "Расшифровать запись"],
  "audio.description": [
    "Upload the recording of “{title}”. It is transcribed, the audio is deleted, and the text is ready to analyse.",
    "Загрузите запись «{title}». Она будет расшифрована, аудио удалено, а текст готов к анализу.",
  ],
  "audio.file": ["Recording", "Запись"],
  "audio.choose": ["Choose a file", "Выбрать файл"],
  "audio.formats": [
    "MP3, M4A, OGG/Opus, WAV, AMR, MP4 and more · up to {limit}",
    "MP3, M4A, OGG/Opus, WAV, AMR, MP4 и другие · до {limit}",
  ],
  "audio.language": ["Spoken language", "Язык разговора"],
  "audio.lang.ru": ["Russian", "Русский"],
  "audio.lang.en": ["English", "Английский"],
  "audio.lang.auto": ["Detect automatically (mixed)", "Определить автоматически (смешанный)"],
  "audio.privacy": [
    "Sent to ElevenLabs for transcription. The audio is not kept here after the transcript is saved. Let participants know the call is recorded.",
    "Отправляется в ElevenLabs для расшифровки. После сохранения текста аудио здесь не хранится. Предупредите участников, что звонок записывается.",
  ],
  "audio.uploading": ["Uploading… {percent}%", "Загрузка… {percent}%"],
  "audio.transcribing": [
    "Transcribing… this usually takes under a minute.",
    "Расшифровка… обычно меньше минуты.",
  ],
  "audio.submit": ["Upload & transcribe", "Загрузить и расшифровать"],
  "audio.done": ["Recording transcribed", "Запись расшифрована"],
  "audio.doneDetail": [
    "Speakers are labelled. Running the analysis next…",
    "Спикеры размечены. Запускаем анализ…",
  ],
  "audio.doneNoAi": [
    "Speakers are labelled. Review the text, then analyse it.",
    "Спикеры размечены. Проверьте текст и запустите анализ.",
  ],
  "audio.failed": ["Could not transcribe the recording", "Не удалось расшифровать запись"],
  "audio.retry": ["Try again", "Попробовать снова"],

} satisfies Entries;
