export const en = {
  common: {
    glossaryParseFailed: (file: string, reason: string) =>
      `Failed to parse glossary file (${file}): ${reason}`,
    contextReadFailed: (fileName: string, reason: string) =>
      `Failed to read the context file "${fileName}": ${reason}`,
  },
  summary: {
    title: "  vsub-cli Processing Summary  ",
    targetAudio: "Target Audio",
    targetSubtitle: "Target Subtitle",
    targetVideo: "Target Video",
    targetFile: "Target File",
    audioActionOptimize: "Audio Optimize",
    audioActionExtract: "Audio Extract",
    duration: "Duration",
    transcription: "Transcription",
    cacheHitBadge: " [Cached ⚡]",
    cachedBadge: "Cached ⚡",
    whisperPrompt: "Whisper Hint",
    keyterms: "Keyterms",
    keytermsValue: (count: number) => `${count} terms`,
    speakers: "Speakers",
    speakerLabels: (count: number) => `${count} labels`,
    detectedLanguage: "Detected Lang",
    outputLanguages: "Output Lang",
    skippedBadge: " (skipped)",
    cachedLangBadge: " (cached)",
    translationModel: "Trans Model",
    subtitleMode: "Subtitle Mode",
    bilingual: "Bilingual",
    bilingualTargetFirst: " (Target ➔ Original)",
    bilingualOriginalFirst: " (Original ➔ Target)",
    glossary: "Glossary",
    glossaryApplied: (count: number) => `${count} terms applied`,
    prompt: "Trans Prompt",
    subtitleLines: "Subtitle Lines",
    linesValue: (count: number) => `${count} lines`,
    chapters: "Chapters",
    chaptersValue: (count: number) => `${count} chapter(s)`,
    backupsHeader: "Backups:",
    outputFilesHeader: "Output Files:",
    segmentsValue: (count: number, sizeStr: string) => `${count} segments${sizeStr}`,
  },
  batchSummary: {
    title: "  vsub-cli Batch Processing Summary  ",
    targetFiles: "Target Files",
    targetFilesValue: (count: number) => `${count} files`,
    results: "Results",
    successCount: (count: number) => `Success: ${count}`,
    failedCount: (count: number) => `Failed: ${count}`,
    skippedCount: (count: number) => `Skipped: ${count}`,
    totalDuration: "Total Time",
    fileDetailsHeader: "Details by File:",
    lineCountBadge: (count: number) => ` [${count} lines]`,
    errorPrefix: "└─ Error:",
    skippedBadge: "(skipped)",
  },
  pipeline: {
    sceneNotesCreating: (lang: string) => `Writing scene notes for ${lang}...`,
    sceneNotesCreated: (lang: string, chars: number) =>
      `Scene notes for ${lang}: written (${chars} chars)`,
    sceneNotesCached: (lang: string, chars: number) =>
      `Scene notes for ${lang}: using cache (${chars} chars)`,
    sceneNotesFailed: (lang: string, reason: string) =>
      `Could not write scene notes for ${lang}; translating without them (${reason})`,
    diarizeUnsupported: (model: string) =>
      `Speaker labels (--diarize) are only requested from OpenRouter's elevenlabs/scribe models and microsoft/mai-transcribe-2.5; not requested for "${model}".`,
    keytermsSkipped: (sent: number, total: number, skipped: number) =>
      `Keyterms: sending ${sent} of ${total} glossary terms; ${skipped} skipped (over 50 characters or 5 words, containing < > { } [ ] \\, or past the first 100)`,
    keytermsUnsupported: (model: string) =>
      `Keyterms are sent only to OpenRouter's elevenlabs/scribe models and microsoft/mai-transcribe-2.5; not sent to "${model}".`,
    translationSaved: (lang: string, saved: number, total: number) =>
      `ℹ️ Saved ${saved}/${total} chunks of the ${lang} translation. Run the same command again to continue from there.`,
    translationResuming: (lang: string, saved: number, total: number) =>
      `  ↻ ${lang}: resuming from the cache (${saved} of ${total} chunks already saved)`,
    startProcessing: (name: string) => `vsub-cli - Processing started: ${name}`,
    mediaNotFound: (path: string) => `Media file not found: ${path}`,
    conflictAbort:
      "Processing aborted due to existing file conflict. (Use --overwrite or --backup)",
    backupCreated: (original: string, backup: string) => `Created backup: ${original} -> ${backup}`,
    cannotBurnAudio:
      "Cannot burn subtitles into audio files. The --burn option is only available for video files (.mp4, .mkv, .mov, etc.).",
    invalidBilingualOrder: (input: string) =>
      `Unsupported bilingual order: "${input}". Available orders: "original-first", "target-first"`,
    unsupportedFormat: (token: string, supported: string) =>
      `Unsupported output format: "${token}". Available formats: ${supported}`,
    invalidTargetLang: (token: string) =>
      `Invalid target language code: "${token}". Valid examples: "ja", "en", "zh", "zh-CN", "pt-BR"`,
    invalidSttProvider: (provider: string) =>
      `Unsupported transcription provider: "${provider}". Supported: openrouter, groq, openai-compatible`,
    invalidLlmProvider: (provider: string) =>
      `Unsupported text generation provider: "${provider}". Supported: gemini, openrouter, openai-compatible`,
    invalidLlmReasoningEffort: (value: string) =>
      `Unsupported reasoning effort: "${value}". Supported: minimal, low, medium, high`,
    geminiTextKeyRequired: "Gemini API key is required for Gemini text generation.",
    openrouterTextKeyRequired: "OpenRouter API key is required for OpenRouter text generation.",
    openrouterSttKeyRequired: "OpenRouter API key is required for OpenRouter transcription.",
    sttGroqAutoHint:
      "💡 Transcribing with Groq because VSUB_OPENROUTER_API_KEY is not set. The default is now OpenRouter (microsoft/mai-transcribe-2.5). To keep Groq and hide this tip, set VSUB_STT_PROVIDER=groq.",
    step1SkipCache:
      "🔊 [1/4] Audio extraction skipped because transcription cache exists [⚡ Cached]",
    step2UseCached: (lang: string, count: number) =>
      `🎙️ [2/4] Using cached transcription${lang} - ${count} lines [⚡ Cached]`,
    step1Optimizing: "🔊 [1/4] Optimizing audio (16kHz mono / low bitrate)...",
    step1Extracting: "🔊 [1/4] Extracting audio (16kHz mono / low bitrate)...",
    step1AudioOptimized: (count: number, size: string) =>
      `🔊 [1/4] Audio optimization complete (${count} segments / ${size})`,
    step1AudioExtracted: (count: number, size: string) =>
      `🔊 [1/4] Audio extraction complete (${count} segments / ${size})`,
    step2Transcribing: (provider: string, model: string, current?: number, total?: number) =>
      current && total && total > 1
        ? `🎙️ [2/4] Transcribing via ${provider} (${model}) [${current}/${total}]...`
        : `🎙️ [2/4] Transcribing via ${provider} (${model})...`,
    step2NoEntries: "⚠️ [2/4] No valid subtitle entries detected from transcription result",
    step2Done: (lang: string, count: number) =>
      `🎙️ [2/4] Transcription complete${lang} - generated ${count} subtitle lines`,
    textTaskRefining: (provider: string, model: string, current: number, total: number) =>
      `Refining transcript via ${provider} (${model}) [${current}/${total} chunks]...`,
    textTaskRefined: (changed: number, total: number, cached = false) =>
      `Transcript refined - ${changed}/${total} lines changed${cached ? " [⚡ Cached]" : ""}`,
    textTaskRefineFallbackWarn: (fallbackChunks: number, totalChunks: number) =>
      `Refinement kept the original text for ${fallbackChunks}/${totalChunks} chunks (the model's answer did not match the input lines)`,
    step2Refining: (provider: string, model: string, current: number, total: number) =>
      `✍️ [2/4] Refining transcript via ${provider} (${model}) [${current}/${total} chunks]...`,
    step2Refined: (changed: number, total: number, cached = false) =>
      `✍️ [2/4] Transcript refined - ${changed}/${total} lines changed${cached ? " [⚡ Cached]" : ""}`,
    step2RefineFallbackWarn: (fallbackChunks: number, totalChunks: number) =>
      `⚠️ [2/4] Refinement kept the original text for ${fallbackChunks}/${totalChunks} chunks (the model's answer did not match the input lines)`,
    step3Cached: (lang: string, count: number) =>
      `  ✔ ${lang} translation (cached: ${count} lines)`,
    step3TranslatingMulti: (
      provider: string,
      model: string,
      currentLangIdx: number,
      totalLangs: number,
      lang: string,
      currentChunk: number,
      totalChunks: number,
    ) =>
      `🌐 [3/4] Translating via ${provider} (${model}) (${currentLangIdx}/${totalLangs} languages: ${lang} [${currentChunk}/${totalChunks} chunks])...`,
    step3TranslatingSingle: (
      provider: string,
      model: string,
      lang: string,
      currentChunk: number,
      totalChunks: number,
    ) =>
      `🌐 [3/4] Translating into ${lang} via ${provider} (${model}) [${currentChunk}/${totalChunks} chunks]...`,
    step3LangDone: (lang: string, count: number) =>
      `  ✔ ${lang} translation complete (${count} lines)`,
    step3AllDone: (provider: string, langs: string, count: number, cached = false) =>
      `🌐 [3/4] ${provider} translation complete (${langs}) - ${count} lines${cached ? " [⚡ Cached]" : ""}`,
    step3SkippedSameLang: (detected: string, target: string) =>
      `🌐 [3/4] Skipped translation because detected language matches target language (${detected} -> ${target})`,
    step3SkippedNoTranslate: (target: string) => `🌐 [3/4] [--no-translate] ${target}`,
    step4Saving: "💾 [4/4] Saving subtitle files...",
    step4Saved: (formats: string) => `💾 [4/4] Subtitle files saved successfully (${formats})`,
    burnStarting: "🎬 Burning subtitles into video with FFmpeg (libx264)...",
    burnDone: "🎬 Subtitle burn-in complete",
    embedStarting: "🎬 Embedding soft subtitle tracks into video with FFmpeg...",
    embedDone: "🎬 Subtitle tracks embedded into video successfully",
    cannotEmbedAudio: "Cannot embed subtitles into an audio file",
    embedUnsupportedContainer: (file: string, ext: string, supported: string) =>
      `Cannot embed subtitle tracks into "${file}": the ${ext} container does not support soft subtitles (supported: ${supported}). Generate the subtitles without --embed, then run "vsub embed <video> <subtitle-file> -o <name>.mkv".`,
    outputPathConflict: (file: string) =>
      `Cannot write "${file}": the path is the input media file or is also used by another output. Specify a different path with -o.`,
    stdoutSingleFormatOnly:
      "Cannot specify multiple formats with --stdout. Please specify a single format (e.g. -f srt).",
    stdoutSingleLangOnly:
      "Cannot specify multiple target languages with --stdout. Please specify a single language.",
    stdoutCannotBurn: "Cannot use --burn with --stdout.",
    stdoutCannotEmbed: "Cannot use --embed with --stdout.",
    savedOriginal: (files: string) => `📄 Saved original subtitles: ${files}`,
    skippedOriginal: (files: string) => `📄 Skipped saving original subtitles: ${files}`,
    keptAudio: (files: string) => `[--keep-audio] Kept intermediate audio file(s): ${files}`,
    errorOccurred: (err: string) => `An error occurred during processing: ${err}`,
  },

  translate: {
    step1Refining: (provider: string, model: string, current: number, total: number) =>
      `✍️ [1/3] Refining subtitle text via ${provider} (${model}) [${current}/${total} chunks]...`,
    step1Refined: (changed: number, total: number, cached = false) =>
      `✍️ [1/3] Subtitle text refined - ${changed}/${total} lines changed${cached ? " [⚡ Cached]" : ""}`,
    step1RefineFallbackWarn: (fallbackChunks: number, totalChunks: number) =>
      `⚠️ [1/3] Refinement kept the original text for ${fallbackChunks}/${totalChunks} chunks (the model's answer did not match the input lines)`,
    started: (name: string) => `vsub-cli translate - Subtitle translation started: ${name}`,
    step1Parsing: "📖 [1/3] Reading and parsing subtitle file...",
    step1Parsed: (count: number) => `📖 [1/3] Subtitle file parsed - detected ${count} entries`,
    step1NoEntries: (name: string) =>
      `Failed to read entries from subtitle file (ensure it is in SRT format): ${name}`,
    step2TranslatingMulti: (
      provider: string,
      model: string,
      currentLangIdx: number,
      totalLangs: number,
      lang: string,
      currentChunk: number,
      totalChunks: number,
    ) =>
      `🌐 [2/3] Translating via ${provider} (${model}) (${currentLangIdx}/${totalLangs} languages: ${lang} [${currentChunk}/${totalChunks} chunks])...`,
    step2TranslatingSingle: (
      provider: string,
      model: string,
      lang: string,
      currentChunk: number,
      totalChunks: number,
    ) =>
      `🌐 [2/3] Translating into ${lang} via ${provider} (${model}) [${currentChunk}/${totalChunks} chunks]...`,
    step2Done: (provider: string, langs: string, count: number, cached = false) =>
      `🌐 [2/3] ${provider} translation complete (${langs}) - ${count} lines${cached ? " [⚡ Cached]" : ""}`,
    step3Saving: "💾 [3/3] Saving subtitle files...",
    step3Saved: (formats: string) => `💾 [3/3] Subtitle files saved successfully (${formats})`,
    stdoutSingleFormatOnly:
      "Cannot specify multiple formats with --stdout. Please specify a single format (e.g. -f srt).",
    stdoutSingleLangOnly:
      "Cannot specify multiple target languages with --stdout. Please specify a single language.",
    subtitleNotFound: (path: string) => `Subtitle file not found: ${path}`,
  },
  chapters: {
    unsupportedFormat: (input: string, supported: string) =>
      `Unsupported chapters format: "${input}". Supported formats: ${supported}`,
    started: (file: string) => `vsub-cli chapters - Generating chapters: ${file}`,
    singleTargetLang: (used: string, requested: string) =>
      `Chapters are generated in one language only. Using "${used}", the first of "${requested}".`,
    step1Resolve: "Resolving transcript entries...",
    step1Parsed: (count: number) => `Parsed ${count} subtitle entries`,
    step2Generating: (provider: string, model: string, lang: string) =>
      `Generating chapters with ${provider} (${model}) [${lang}]...`,
    step2Done: (count: number) => `Generated ${count} chapters`,
    step2Cached: (count: number) => `Loaded ${count} chapters [⚡ Cached]`,
    tooFewChapters: (count: number) =>
      `Only ${count} chapters remain. YouTube shows chapters only when there are at least 3, each 10 seconds or longer.`,
    step3Saving: "Saving chapters file...",
    step3Saved: (path: string) => `Saved chapters to ${path}`,
    noEntries: "No subtitle entries found to generate chapters.",
  },
  summarize: {
    unsupportedFormat: (input: string, supported: string) =>
      `Unsupported summary format: "${input}". Supported formats: ${supported}`,
    started: (file: string) => `vsub-cli summarize - Generating summary: ${file}`,
    singleTargetLang: (used: string, requested: string) =>
      `Summaries are generated in one language only. Using "${used}", the first of "${requested}".`,
    step1Resolve: "Resolving transcript entries...",
    step1Parsed: (count: number) => `Parsed ${count} subtitle entries`,
    step2Generating: (provider: string, model: string, lang: string) =>
      `Generating summary with ${provider} (${model}) [${lang}]...`,
    step2Done: "Generated summary successfully",
    step2Cached: "Loaded summary [⚡ Cached]",
    step3Saving: "Saving summary file...",
    step3Saved: (path: string) => `Saved summary to ${path}`,
    noEntries: "No subtitle entries found to generate summary.",
  },
  ffmpeg: {
    notFound: (ffmpegPath: string) =>
      `ffmpeg executable not found (specified path: "${ffmpegPath}").\nPlease install ffmpeg and add it to your PATH, or set VSUB_FFMPEG_PATH in environment / CLI option --ffmpeg-path.`,
    mediaNotFound: (path: string) => `Specified media file not found: ${path}`,
    extractNoOutput: "Failed to extract audio. Temporary file was not created.",
    videoNotFound: (path: string) => `Specified video file not found: ${path}`,
    subtitleNotFound: (path: string) => `Specified subtitle file not found: ${path}`,
    burnNotVideo: (name: string, supported: string) =>
      `Cannot burn subtitles into a non-video file: ${name} (supported video formats: ${supported})`,
    burnOriginalTracksWarning: (video: string, output: string) =>
      `Could not keep all the tracks of ${video} in ${output}; burned with only the video and audio tracks FFmpeg selects by default.`,
    burnFailed: (detail: string) => `Failed to burn subtitles into video with FFmpeg: ${detail}`,
    burnNoOutput: (path: string) =>
      `Failed to burn subtitles: Output file was not created at ${path}`,
    unsupportedContainer: (ext: string, supported: string) =>
      `Unsupported video container for soft subtitles: ${ext || "(none)"}. Supported containers: ${supported}`,
    embedNotVideo: (name: string, supported: string) =>
      `Cannot embed subtitles into a non-video file: ${name} (supported video formats: ${supported})`,
    embedNoSubtitles: "At least one subtitle track is required to embed into video",
    embedFailed: (detail: string) => `Failed to embed subtitles into video with FFmpeg: ${detail}`,
    embedOriginalTracksWarning: (video: string, output: string) =>
      `Could not keep the original subtitle tracks of ${video} in ${output}; embedded only the new subtitle tracks.`,
    embedNoOutput: (path: string) =>
      `Failed to embed subtitles: Output file was not created at ${path}`,
  },
  burn: {
    started: (video: string, sub: string) =>
      `vsub-cli burn - Subtitle burn-in started: ${video} + ${sub}`,
    videoNotFound: (path: string) => `Video file not found: ${path}`,
    notVideoFile: (name: string) => `Cannot burn subtitles into non-video format: ${name}`,
    subtitleNotFound: (path: string) => `Subtitle file not found: ${path}`,
    invalidPosition: (pos: string) =>
      `Invalid subtitle burn position "${pos}". Valid positions are: bottom (default), top, center.`,
    invalidFontSize: (size: string) =>
      `Invalid subtitle font size "${size}". Must be small, medium, large, or a positive number.`,
  },
  embed: {
    started: (video: string, subtitles: number, chapters: number) => {
      const tracks = `${subtitles} subtitle track(s)`;
      const chapterCount = `${chapters} chapter(s)`;
      const counts = chapters ? (subtitles ? `${tracks}, ${chapterCount}` : chapterCount) : tracks;
      return `vsub-cli embed - ${subtitles ? "Soft subtitle" : "Chapter"} embedding started: ${video} (${counts})`;
    },
    videoNotFound: (path: string) => `Video file not found: ${path}`,
    notVideoFile: (name: string) => `Cannot embed subtitles into non-video format: ${name}`,
    subtitleNotFound: (path: string) => `Subtitle file not found: ${path}`,
    noSubtitles: "Specify at least one subtitle file or --chapters <file> to embed into the video.",
    chaptersNotFound: (file: string) => `Chapters file not found: ${file}`,
    chaptersUnsupportedFormat: (file: string) =>
      `Cannot read chapters from "${file}": use a .txt, .json, or .vtt file written by vsub chapters.`,
    chaptersInvalidLine: (file: string, line: number) =>
      `Line ${line} of "${file}" is not a chapter line (expected "MM:SS Title" or "HH:MM:SS Title").`,
    chaptersInvalidJson: (file: string) =>
      `"${file}" is not a chapters JSON file (expected an array of objects with "seconds" and "title").`,
    chaptersInvalidVtt: (file: string) =>
      `"${file}" is not a WebVTT chapters file (it must start with WEBVTT, and each cue needs a title).`,
    chaptersEmpty: (file: string) => `No chapters found in "${file}".`,
    chaptersDuplicateStart: (file: string, time: string) =>
      `"${file}" has more than one chapter starting at ${time}.`,
    chaptersProbeFailed: (video: string, detail: string) =>
      `Could not read the length and chapters of "${video}" with ffprobe: ${detail}`,
    chaptersBeyondDuration: (file: string, time: string, duration: string) =>
      `The chapter at ${time} in "${file}" starts at or after the end of the video (${duration}).`,
    existingChaptersWarning: (video: string, count: number) =>
      `"${video}" already has ${count} chapter(s).`,
    promptReplaceChapters: (count: number) =>
      `Replace them with the ${count} new chapter(s) in the output? (y/N): `,
    replaceChaptersAborted:
      "⚠️  Processing aborted. (Re-run with --replace-chapters to replace the original chapters)",
    replaceChaptersRequired: (video: string, count: number) =>
      `"${video}" already has ${count} chapter(s). Specify --replace-chapters to replace them in a non-interactive environment.`,
    replaceChaptersWithoutChapters: "--replace-chapters requires --chapters <file>.",
    unsupportedContainer: (file: string, ext: string, supported: string) =>
      `Cannot embed subtitle tracks into "${file}": the ${ext || "(no extension)"} container does not support soft subtitles (supported: ${supported}). Specify an output file with a supported container, for example "-o <name>.mkv".`,
    stepEmbedding: (subtitles: number, chapters: number): string => {
      if (chapters === 0) return "Embedding subtitle track(s) via FFmpeg stream copy...";
      if (subtitles === 0) return "Embedding chapters via FFmpeg stream copy...";
      return "Embedding subtitle track(s) and chapters via FFmpeg stream copy...";
    },
    stepSaved: (path: string, _subtitles: number, _chapters: number) =>
      `Embedded video saved successfully: ${path}`,
  },

  batch: {
    noMediaFiles: (targets: string) =>
      `\n⚠️  No supported video or audio media files found.\n   Specified path(s): ${targets}\n`,
    started: (count: number) => `vsub-cli batch - Batch processing started (${count} files)`,
    processingItem: (file: string, dir: string) => `📁 Processing: ${file} (${dir})`,
    completedItem: (file: string) => `✔ Completed (${file})`,
    failedItem: (err: string) => `✖ Failed: ${err}`,
    failFastAbort: "⚠️  [--fail-fast] Aborting remaining batch jobs due to error.\n",
    fatalError: (err: string) => `Fatal error occurred during batch processing: ${err}`,
  },
  safety: {
    existingFilesWarning: "The following output file(s) already exist:",
    promptOverwrite: "Overwrite and continue? (y/N): ",
    aborted: "⚠️  Processing aborted. (You can re-run with --overwrite or --backup)",
    nonInteractiveError:
      "Existing target file(s) detected. Please specify --overwrite or --backup to proceed in non-interactive environment.",
  },
  init: {
    notInteractive:
      "vsub init is interactive and must be run from a terminal (standard input is not a terminal). To configure without the wizard, use vsub config set (for example, vsub config set --openrouter-key <key>) or environment variables such as VSUB_OPENROUTER_API_KEY.",
    bannerTitle: "🎬 vsub-cli Initial Setup & Verification Wizard",
    configLocation: (path: string) => `Config file location: ${path}`,
    description1:
      "This wizard verifies API keys and FFmpeg connectivity, then configures preferences.",
    description2: "Press Enter to keep current or bracketed values.",
    openaiCompatibleSttNotice:
      "  OpenAI-compatible transcription uses the URL, key and model from vsub config set (--openai-compatible-stt-base-url, --openai-compatible-stt-key, --openai-compatible-stt-model) or the VSUB_OPENAI_COMPATIBLE_STT_* environment variables.",
    openaiCompatibleLlmNotice:
      "  OpenAI-compatible text generation uses the URL, key and model from vsub config set (--openai-compatible-llm-base-url, --openai-compatible-llm-key, --openai-compatible-llm-model) or the VSUB_OPENAI_COMPATIBLE_LLM_* environment variables.",
    step1Title: "▶ [1/4] Speech Recognition Provider & API Key",
    step1Url: (url: string) => `  Get API key at: ${url}`,
    currentSetting: (val: string) => `  Current: ${val}`,
    promptSttProvider: (current: string) =>
      `  Transcription provider (openrouter/groq) [${current}]: `,
    promptGroqCurrent: "  Enter Groq API Key (Enter to keep current): ",
    promptGroqNew: "  Enter Groq API Key (Enter to skip): ",
    skippedGroq: "  ⚠️  Groq API key skipped (can be configured later).\n",
    testingGroq: "  ⏳ Testing Groq API connection...",
    groqSuccess: (count?: number) =>
      `  ✔ Groq API connection successful${count === undefined ? "" : ` (${count} models available)`}`,
    groqFailed: (err: string) => `  ✖ Groq API connection failed: ${err}`,
    promptOpenRouterCurrent: "  Enter OpenRouter API Key (Enter to keep current): ",
    promptOpenRouterNew: "  Enter OpenRouter API Key (Enter to skip): ",
    skippedOpenRouter: "  ⚠️  OpenRouter API key skipped (can be configured later).\n",
    testingOpenRouter: "  ⏳ Testing OpenRouter API connection...",
    openrouterSuccess: "  ✔ OpenRouter API connection successful",
    openrouterFailed: (err: string) => `  ✖ OpenRouter API connection failed: ${err}`,
    openrouterEnvNotice:
      "  OPENROUTER_API_KEY is set in the environment; press Enter to use it (it is not saved to the config file).",
    retryPrompt: "  Retry? [Y/n/s (s=save anyway)]: ",
    savedUnverified: "  ⚠️  Saved key without verification.\n",
    usingEnvKeyUnverified:
      "  ⚠️  Using the key from the environment variable without verification (not saved to the config file).\n",
    step2Title:
      "▶ [2/4] Text Generation Provider & API Key (for Translation, Chapters and Summaries)",
    promptLlmProvider: (current: string) =>
      `  Text generation provider (gemini/openrouter) [${current}]: `,
    usingOpenRouterFromStep1: "  Using the OpenRouter API key from step 1.",
    step2Url: (url: string) => `  Get API key at: ${url}`,
    promptGeminiCurrent: "  Enter Gemini API Key (Enter to keep current): ",
    promptGeminiNew: "  Enter Gemini API Key (Enter to skip): ",
    skippedGemini: "  ⚠️  Gemini API key skipped (can be configured later).\n",
    testingGemini: "  ⏳ Testing Gemini API connection...",
    geminiSuccess: (model: string) => `  ✔ Gemini API connection successful (model: ${model})`,
    geminiFailed: (err: string) => `  ✖ Gemini API connection failed: ${err}`,
    step3Title: "▶ [3/4] FFmpeg Verification (for Audio Extraction & Burn-in)",
    testingFfmpeg: (path: string) => `  ⏳ Checking FFmpeg (${path})...`,
    ffmpegInstallHeader: "  ※ FFmpeg installation commands:",
    ffmpegInstallWindows: (a: string, b: string) => `     Windows : ${a} or ${b}`,
    ffmpegSuccess: (version: string) => `  ✔ FFmpeg detected: ${version}`,
    ffmpegFailed: (err: string) => `  ✖ FFmpeg not found or failed: ${err}`,
    promptFfmpegPath: "  Enter FFmpeg path (or Enter to keep/skip): ",
    step4Title: "▶ [4/4] Default Preferences",
    promptDisplayLang: (current: string) => `  CLI Display Language [${current}] (en/ja): `,
    promptTargetLang: (current: string) => `  Default Target Subtitle Language [${current}]: `,
    promptGeminiModel: (current: string) => `  Default Gemini Model [${current}]: `,
    promptGroqModel: (current: string) => `  Default Groq Whisper Model [${current}]: `,
    promptOpenRouterModel: (current: string) =>
      `  Default OpenRouter transcription model [${current}]: `,
    promptOpenRouterLlmModel: (current: string) =>
      `  Default OpenRouter text generation model [${current}]: `,
    configSaved: (path: string) =>
      `\n🎉 Setup completed successfully!\nSettings saved to: ${path}\n`,
    configNotSaved: "The settings you entered in this wizard were not saved.",
    noApiKeyProvided: "API key not provided",
    quickStartTitle: "🚀 Quick Start:",
    quickStartTranscribe: "Transcribe & generate subtitles",
    quickStartMultiLanguage: "Multi-language subtitle output",
    quickStartBilingual: "Bilingual subtitles",
    quickStartBurn: "Burn subtitles into video (hardsub)",
    quickStartBatch: "Batch process directory",
    quickStartHelp: "Display all options",
  },
  config: {
    pathLine: (path: string) => `Configuration file path: ${path}`,
    showHeader: (path: string) => `📁 Config File: ${path}`,
    showLabels: {
      lang: "Display Language",
      targetLang: "Target Language",
      groqApiKey: "Groq API Key",
      geminiApiKey: "Gemini API Key",
      openrouterApiKey: "OpenRouter API Key",
      transcription: "Transcription",
      textGeneration: "Text Generation",
      refine: "Refine Transcript",
      diarize: "Speaker Labels",
      keyterms: "Glossary Keyterms",
      autoContext: "Auto Scene Notes",
      ffmpegPath: "FFmpeg Path",
      whisperPrompt: "Whisper Prompt",
      prompt: "Translate Prompt",
      glossary: "Glossary",
      geminiModel: "Gemini Model",
      groqModel: "Groq Model",
      openrouterSttModel: "OpenRouter STT Model",
      openrouterLlmModel: "OpenRouter LLM Model",
      llmReasoningEffort: "LLM Reasoning Effort",
      openaiCompatibleSttBaseUrl: "OpenAI-compatible STT URL",
      openaiCompatibleSttApiKey: "OpenAI-compatible STT API Key",
      openaiCompatibleSttModel: "OpenAI-compatible STT Model",
      openaiCompatibleLlmBaseUrl: "OpenAI-compatible LLM URL",
      openaiCompatibleLlmApiKey: "OpenAI-compatible LLM API Key",
      openaiCompatibleLlmModel: "OpenAI-compatible LLM Model",
      openaiCompatibleLlmReasoningEffort: "OpenAI-compatible LLM Reasoning Effort",
      concurrency: "Concurrency",
      maxLength: "Max Length",
      burnPosition: "Burn Position",
      burnFontSize: "Burn Font Size",
      updateCheck: "Update Check",
    },
    notConfigured: "(Not configured)",
    enabled: "Enabled",
    disabled: "Disabled",
    keytermsDefault: "Default (microsoft/mai-transcribe-2.5 only)",
    chars: (n: number) => `${n} chars`,
    invalidProvider: (provider: string) => `invalid provider "${provider}"`,
    setNothing:
      "⚠️ Please specify settings to save. (Example: vsub config set --gemini-model gemini-3.8-flash)",
    invalidDisplayLang: (value: string) =>
      `Invalid display language: "${value}". Supported languages: "en", "ja"`,
    invalidOpenAICompatibleUrl: (flag: string, value: string, example: string) =>
      `Invalid URL for ${flag}: "${value}". Use an http:// or https:// URL such as ${example}.`,
    invalidRefine: (value: string) => `Invalid value for --refine: "${value}". Use true or false.`,
    invalidDiarize: (value: string) =>
      `Invalid value for --diarize: "${value}". Use true or false.`,
    invalidKeyterms: (value: string) =>
      `Invalid value for --keyterms: "${value}". Use true or false.`,
    invalidAutoContext: (value: string) =>
      `Invalid value for --auto-context: "${value}". Use true or false.`,
    setSaved: (path: string) => `✅ Configuration updated and saved: ${path}`,
    missingKeysHeader: "\n🔑 API keys missing. Starting interactive setup.",
    requiredKeysMissing: (items: string[]) =>
      `Required API key(s) are not configured:\n- ${items.join("\n- ")}\nPlease set them via interactive prompt, .env file, or environment variables.`,
    openRouterKeyHint:
      "VSUB_OPENROUTER_API_KEY (Get at: https://openrouter.ai/keys; the generic OPENROUTER_API_KEY is read only with --stt-provider openrouter, --llm-provider openrouter, VSUB_STT_PROVIDER=openrouter, or VSUB_LLM_PROVIDER=openrouter; Gemini keys VSUB_GEMINI_API_KEY / GEMINI_API_KEY can also be used for translation)",
    groqKeyHint: "VSUB_GROQ_API_KEY / GROQ_API_KEY (Get at: https://console.groq.com/)",
    geminiKeyHint: "VSUB_GEMINI_API_KEY / GEMINI_API_KEY (Get at: https://aistudio.google.com/)",
    missingKeysNote: "Note: Entered keys will be saved globally for future use at:",
    promptOpenRouterKey: "1. Enter OpenRouter API Key (https://openrouter.ai/keys): ",
    promptGroqKey: "1. Enter Groq API Key (https://console.groq.com/): ",
    promptGeminiKey: "2. Enter Gemini API Key (https://aistudio.google.com/): ",
    missingKeysSaved: "✅ Configuration saved successfully.\n",
    unreadableConfig: (path: string, reason: string) =>
      `The existing config file could not be read: ${path} (${reason}). Nothing was saved. Fix or delete the file, then run the command again.`,
    dirPermissionWarning: (dir: string, reason: string) =>
      `⚠️ Could not restrict the permissions of the config directory to 700: ${dir} (${reason}). The config file itself is still written with mode 600.`,
  },
  cache: {
    pathLine: (dir: string) => `Cache directory: ${dir}`,
    statsHeader: (dir: string) => `📁 Cache Directory: ${dir}`,
    statsLabels: { count: "Cached Files", totalSize: "Total Size" },
    files: (n: number) => `${n} files`,
    cleaned: (n: number, size: string, dir: string) =>
      `✅ Cleared ${n} cache files (${size} freed) from: ${dir}`,
  },
  gemini: {
    modelRetiredDefault: (model: string) =>
      `Default Gemini model '${model}' not found or may be retired by Google.\n` +
      `  • Please update vsub-cli: npm install -g vsub-cli\n` +
      `  • Or specify an alternative model with --gemini-model (Models list: https://ai.google.dev/gemini-api/docs/models)`,
    modelNotFoundCustom: (model: string) =>
      `Specified Gemini model '${model}' was not found. Please check model name or API permissions.\n` +
      `  • Available models: https://ai.google.dev/gemini-api/docs/models`,
  },
  openaiCompatible: {
    notConfigured: (side: "stt" | "llm") =>
      `OpenAI-compatible ${side === "stt" ? "transcription" : "text generation"} is not configured:`,
    baseUrlRequired: (side: "stt" | "llm") =>
      `Base URL: set VSUB_OPENAI_COMPATIBLE_${side === "stt" ? "STT" : "LLM"}_BASE_URL or run vsub config set --openai-compatible-${side}-base-url <url> (e.g. http://localhost:${side === "stt" ? "8000" : "11434"}/v1)`,
    baseUrlInvalid: (side: "stt" | "llm", value: string) =>
      `Base URL "${value}" is not a valid http:// or https:// URL: set VSUB_OPENAI_COMPATIBLE_${side === "stt" ? "STT" : "LLM"}_BASE_URL or run vsub config set --openai-compatible-${side}-base-url <url> (e.g. http://localhost:${side === "stt" ? "8000" : "11434"}/v1)`,
    modelRequired: (side: "stt" | "llm") =>
      `Model: use --${side}-model, set VSUB_OPENAI_COMPATIBLE_${side === "stt" ? "STT" : "LLM"}_MODEL, or run vsub config set --openai-compatible-${side}-model <model>`,
    modelNotFound: (model: string, baseUrl: string) =>
      `Model '${model}' was not found on the OpenAI-compatible API (${baseUrl}).\n  • Check the model name: --llm-model, VSUB_OPENAI_COMPATIBLE_LLM_MODEL, or vsub config set --openai-compatible-llm-model <model>`,
  },
  openrouter: {
    modelRetiredDefault: (model: string) =>
      `Default OpenRouter model '${model}' not found.\n` +
      `  • Please update vsub-cli or check available models at https://openrouter.ai/models\n` +
      `  • Or specify an alternative model with --llm-model`,
    modelNotFoundCustom: (model: string) =>
      `Specified OpenRouter model '${model}' was not found. Please check model name or API permissions.\n` +
      `  • Available models: https://openrouter.ai/models\n` +
      `  • Or specify an alternative model with --llm-model`,
    insufficientCredits:
      "OpenRouter returned 402 Insufficient Credits.\n" +
      "  • Check your credit balance: https://openrouter.ai/credits\n" +
      "  • Lower --concurrency if running concurrent requests exceeds reserved credit limits",
  },
  licenses: {
    bannerTitle: "                  vsub-cli Third-Party Software Licenses                  ",
    intro1:
      "vsub-cli uses the following third-party open-source software (the standalone executables bundle these packages together with the Node.js runtime).",
    intro2: "Each line shows the name, version, license, and repository.",
    footerHint:
      "* Full license text is available via `vsub licenses --full` or in the bundled `THIRD_PARTY_LICENSES.txt`.",
  },
  update: {
    downloadFailed: (url: string, status: number, statusText: string) =>
      `Failed to download ${url}: HTTP ${status} ${statusText}`,
    extractFailed: (archivePath: string, detail: string) =>
      `Failed to extract archive ${archivePath}: ${detail}`,
    binaryNotInArchive: (binaryName: string) =>
      `Extracted archive did not contain expected binary: ${binaryName}`,
    renamePermissionDenied: (path: string) =>
      `Permission denied renaming ${path}. Please re-run with Administrator privileges.`,
    placePermissionDenied: (path: string) =>
      `Permission denied placing new binary at ${path}. Please re-run with Administrator privileges.`,
    writePermissionDenied: (path: string) =>
      `Permission denied writing to ${path}. Please re-run with sudo.`,
    releaseInfoFailed: "Failed to retrieve latest release information from GitHub.",
    noReleaseAsset: (platform: string, arch: string, asset: string, url: string) =>
      `No standalone binary release asset found for platform '${platform}' and architecture '${arch}' (${asset}).\nPlease visit: ${url}`,
    checkAvailable: (latest: string, current: string) =>
      `v${latest} available (current: v${current})`,
    available: (current: string, latest: string) => `Update available: v${current} ➔ v${latest}`,
    commandHint: (cmd: string) => `Run: ${cmd}`,
    releaseNotes: (url: string) => `Release notes: ${url}`,
    checking: "Checking for updates...",
    alreadyLatest: (version: string) => `vsub-cli is already up to date (v${version}).`,
    npmEnvNotice: "vsub-cli is running in an npm / Node.js environment.",
    npmEnvUpdateHint: (cmd: string) => `To update to the latest version, run:\n   ${cmd}`,
    checksumMismatch: (expected: string, actual: string) =>
      `Checksum mismatch! Expected: ${expected}, but got: ${actual}`,
    checksumMissing: (url: string) =>
      `The release does not include SHA256SUMS.txt, so the download cannot be verified. The update was stopped and the current binary was left unchanged. To update manually, see: ${url}`,
    checksumEntryMissing: (asset: string, url: string) =>
      `SHA256SUMS.txt has no checksum for ${asset}, so the download cannot be verified. The update was stopped and the current binary was left unchanged. To update manually, see: ${url}`,
    successTitle: "vsub-cli updated successfully!",
    updatedVersion: "Updated Version",
    binaryLocation: "Binary Path",
  },
};
