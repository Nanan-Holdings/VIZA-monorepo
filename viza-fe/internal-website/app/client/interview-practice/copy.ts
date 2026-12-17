import type { InterfaceLocale } from "@/lib/i18n/locale";

export type InterviewRequired = "city" | "time" | "money" | "work" | "ties" | "detail";
export type OfficerId = "miller" | "chen" | "williams" | "garcia" | "obama";

export type InterviewStepCopy = {
  topic: string;
  question: string;
  required: InterviewRequired[];
  followUp: string;
};

export const INTERVIEW_VISA_TYPES = ["us_b1b2", "us_f1", "uk_visitor", "schengen_tourist"] as const;
export type InterviewVisaType = (typeof INTERVIEW_VISA_TYPES)[number];

export function isInterviewVisaType(value: unknown): value is InterviewVisaType {
  return typeof value === "string" && (INTERVIEW_VISA_TYPES as readonly string[]).includes(value);
}

export type InterviewVisaCopy = {
  /** Short name used inside labels, for example "B1/B2". */
  short: string;
  /** Full name shown on the visa-type choice. */
  label: string;
  description: string;
  checklistItems: Array<{ label: string; description: string }>;
  plan: InterviewStepCopy[];
};

export type InterviewOfficer = {
  id: OfficerId;
  name: string;
  title: string;
  style: string;
  pressure: string;
  description: string;
  image: string;
  avatarId: string;
  voice: string;
  voiceGender: "male" | "female";
  speechRate: number;
};

type FeatureCopy = { icon: string; title: string; description: string };
type StepCopy = { number: number; title: string; description: string };
type TipCopy = { icon: string; text: string };

export type InterviewCopy = {
  start: {
    navLabel: string;
    badge: string;
    titleLead: string;
    titleAccent: string;
    description: string;
    startButton: string;
    stats: Array<{ value: string; label: string }>;
    liveOfficer: string;
    protocol: string;
    currentQuestion: string;
    previewQuestion: string;
    featuresLabel: string;
    features: FeatureCopy[];
    stepsLabel: string;
    steps: StepCopy[];
    readyTitle: string;
    readyDescription: string;
    readyButton: string;
    systemNormal: string;
    engineRunning: string;
    footerLabel: string;
  };
  checklist: {
    back: string;
    stepOne: string;
    stepTwo: string;
    title: string;
    description: string;
    visaTitle: string;
    checked: string;
    pending: string;
    checkedCount: string;
    nextButton: string;
  };
  officer: {
    back: string;
    materialsConfirmed: string;
    title: string;
    description: string;
    currentSelection: string;
    interviewerSuffix: string;
    pressure: string;
    simulationNotice: string;
    startButton: string;
  };
  interview: {
    /** Contains {visa}. */
    statusPill: string;
    /** Contains {visa}. */
    protocol: string;
    muted: string;
    readingEnabled: string;
    endButton: string;
    realtimeAnalysis: string;
    aiScanning: string;
    metrics: { confidence: string; fluency: string; emotion: string };
    quickReview: string;
    answerTags: {
      complete: string;
      tooShort: string;
      specificNumber: string;
      clearDestination: string;
      funding: string;
      timing: string;
      work: string;
      family: string;
    };
    tipsTitle: string;
    tips: {
      funding: TipCopy[];
      work: TipCopy[];
      ties: TipCopy[];
      time: TipCopy[];
      lodging: TipCopy[];
      cities: TipCopy[];
      purpose: TipCopy[];
      general: TipCopy[];
    };
    loading: string;
    consularOfficer: string;
    avatarAnimation: string;
    connectedStatus: string;
    connectingStatus: string;
    fallbackStatus: string;
    currentQuestion: string;
    starting: string;
    stopRecording: string;
    startSpeaking: string;
    viewReport: string;
    responding: string;
    recordingStatus: string;
    transcriptTitle: string;
    transcriptDescription: string;
    answerCountSuffix: string;
    transcriptEmpty: string;
    officerLabel: string;
    applicantLabel: string;
    listeningPlaceholder: string;
    answerPlaceholder: string;
    stopAndSend: string;
    voiceAnswer: string;
    sendAnswer: string;
    engineRunning: string;
    /** Contains {visa}. */
    footerLabel: string;
    unsupportedSpeechRecognition: string;
  };
  report: {
    /** Contains {visa}. */
    footerLabel: string;
    /** Contains {visa}. */
    title: string;
    overallScore: string;
    passProbability: string;
    completed: string;
    modules: string;
    retry: string;
    dimensionsTitle: string;
    dimensions: { clarity: string; confidence: string; consistency: string; narrativeAlignment: string };
    insightsTitle: string;
    strengthsTitle: string;
    improvementsTitle: string;
    analysisTitle: string;
    analysisPrefix: string;
    systemNormal: string;
    reportGenerated: string;
    passLikelihood: { high: string; medium: string; low: string };
    flagLabels: { strong: string; weak: string; neutral: string };
    fallback: {
      strengths: string[];
      improvements: string[];
      note: string;
      topic: string;
      unanswered: string;
    };
  };
  loadingReport: { title: string; description: string };
  plan: {
    endingTopic: string;
    endingMessage: string;
    fallbackQuestions: string[];
  };
  visas: Record<InterviewVisaType, InterviewVisaCopy>;
};

const OFFICER_IMAGE =
  "https://images.unsplash.com/photo-1560250097-0b93528c311a?w=560&h=800&fit=crop&crop=top";

type OfficerDefinition = Omit<InterviewOfficer, "title" | "style" | "pressure" | "description" | "voice"> & {
  voices: Record<InterfaceLocale, string>;
  display: Record<InterfaceLocale, Pick<InterviewOfficer, "title" | "style" | "pressure" | "description">>;
};

const OFFICER_DEFINITIONS: OfficerDefinition[] = [
  {
    id: "miller",
    name: "Miller",
    image: OFFICER_IMAGE,
    avatarId: "officer_miller",
    voiceGender: "male",
    speechRate: 0.88,
    voices: { zh: "zh-CN-YunxiNeural", en: "en-US-GuyNeural" },
    display: {
      zh: { title: "标准型", pressure: "标准", style: "沉稳、中性、按真实窗口节奏核实核心事实", description: "节奏均衡，适合第一次练习" },
      en: { title: "Standard", pressure: "Standard", style: "Calm and neutral, checking core facts at a realistic window pace", description: "Balanced pacing for a first practice" },
    },
  },
  {
    id: "chen",
    name: "Chen",
    image: "https://images.unsplash.com/photo-1573496799652-408c2ac9fe98?w=560&h=800&fit=crop&crop=top",
    avatarId: "officer_chen",
    voiceGender: "female",
    speechRate: 1.02,
    voices: { zh: "zh-CN-XiaoxiaoNeural", en: "en-US-AriaNeural" },
    display: {
      zh: { title: "快速型", pressure: "较高", style: "语速较快、问题极短、回答含糊时立即追问", description: "短而快速的问题，训练临场反应" },
      en: { title: "Fast-paced", pressure: "High", style: "Fast delivery and very short questions, with immediate follow-ups when answers are vague", description: "Short, fast questions to train quick responses" },
    },
  },
  {
    id: "williams",
    name: "Williams",
    image: "https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=560&h=800&fit=crop&crop=top",
    avatarId: "officer_williams",
    voiceGender: "male",
    speechRate: 0.93,
    voices: { zh: "zh-CN-YunjianNeural", en: "en-US-DavisNeural" },
    display: {
      zh: { title: "核验型", pressure: "较高", style: "关注时间、金额、工作年限和前后陈述是否一致", description: "重视细节和材料一致性" },
      en: { title: "Verifier", pressure: "High", style: "Focuses on timing, amounts, work history, and consistency across your statements", description: "Careful about details and document consistency" },
    },
  },
  {
    id: "garcia",
    name: "Garcia",
    image: "https://images.unsplash.com/photo-1580489944761-15a19d654956?w=560&h=800&fit=crop&crop=top",
    avatarId: "officer_garcia",
    voiceGender: "female",
    speechRate: 0.84,
    voices: { zh: "zh-CN-XiaoyiNeural", en: "en-US-JennyNeural" },
    display: {
      zh: { title: "自然型", pressure: "较低", style: "语气自然但保持专业，通过简短对话了解旅行真实性", description: "自然的氛围，适合建立信心" },
      en: { title: "Conversational", pressure: "Low", style: "Natural but professional, using a short conversation to understand whether the trip is genuine", description: "A natural atmosphere to build confidence" },
    },
  },
  {
    id: "obama",
    name: "Obama",
    image: "/images/interview-officers/obama-simulation.png",
    avatarId: "officer_obama",
    voiceGender: "male",
    speechRate: 0.9,
    voices: { zh: "zh-CN-YunyangNeural", en: "en-US-TonyNeural" },
    display: {
      zh: { title: "总统风格", pressure: "标准", style: "沉着、自信、善于用简短追问核实回答的逻辑和真实性；不模仿政治演讲", description: "特别体验形象，沉着而有逻辑" },
      en: { title: "Presidential style", pressure: "Standard", style: "Composed and confident, using concise follow-ups to test logic and credibility; no political speech imitation", description: "A special experience with a calm, logical style" },
    },
  },
];

export const OFFICER_IDS = OFFICER_DEFINITIONS.map(({ id }) => id);

export function getOfficerProfile(id: string, locale: InterfaceLocale): InterviewOfficer {
  const definition = OFFICER_DEFINITIONS.find((item) => item.id === id) ?? OFFICER_DEFINITIONS[0];
  return {
    id: definition.id,
    name: definition.name,
    image: definition.image,
    avatarId: definition.avatarId,
    voiceGender: definition.voiceGender,
    speechRate: definition.speechRate,
    voice: definition.voices[locale],
    ...definition.display[locale],
  };
}

const enCopy: InterviewCopy = {
  start: {
    navLabel: "Practice interview",
    badge: "AI visa interview simulation · U.S. · UK · Schengen",
    titleLead: "One practice session,",
    titleAccent: "one less surprise",
    description: "Practice a realistic conversation with an AI consular officer. When you finish, review a score with question-by-question notes and practice tips.",
    startButton: "▶ Start practice interview",
    stats: [
      { value: "AI", label: "Consular officer" },
      { value: "Each", label: "Answer report" },
      { value: "Free", label: "Unlimited practice" },
    ],
    liveOfficer: "Live · Consular officer",
    protocol: "Protocol: B1/B2",
    currentQuestion: "Current question",
    previewQuestion: "What are you going to the U.S. for?",
    featuresLabel: "Key features",
    features: [
      { icon: "👨‍💼", title: "Realistic questions", description: "The AI uses concise consular language to recreate the pressure of a real visa window: direct questions and follow-ups without coaching." },
      { icon: "🎙️", title: "Two-way voice", description: "Answer by voice and hear the AI read each question aloud. Build spoken clarity and response speed through immersive practice." },
      { icon: "📊", title: "Answer-by-answer report", description: "Get an automatic report with an overall score, pass likelihood, and question-by-question notes with practice tips." },
    ],
    stepsLabel: "How it works",
    steps: [
      { number: 1, title: "Start", description: "Enter the AI practice interview directly. No registration is required, and practice is free." },
      { number: 2, title: "Answer by voice or text", description: "The AI asks one question at a time at a realistic pace, with voice answers supported." },
      { number: 3, title: "Read your report", description: "Receive an overall score, question-by-question notes, and practice tips." },
    ],
    readyTitle: "Ready to begin?",
    readyDescription: "The interview gives you one chance; practice gives you as many as you need.",
    readyButton: "Start now →",
    systemNormal: "System normal",
    engineRunning: "AI engine running",
    footerLabel: "U.S., UK and Schengen visa practice",
  },
  checklist: {
    back: "← Back",
    stepOne: "Interview preparation",
    stepTwo: "2 Choose an officer",
    title: "Confirm your materials",
    description: "Choose the visa you are practicing for, then check the documents you will bring. This only confirms your preparation; no personal profile is required.",
    visaTitle: "Visa type",
    checked: "Confirmed",
    pending: "To confirm",
    checkedCount: "confirmed",
    nextButton: "Next: choose an officer",
  },
  officer: {
    back: "← Back to materials",
    materialsConfirmed: "Materials confirmed",
    title: "Who would you like to practice with?",
    description: "Each officer has a different pace and follow-up style. The report uses the same assessment standard.",
    currentSelection: "Current selection:",
    interviewerSuffix: "officer",
    pressure: "Pressure",
    simulationNotice: "AI simulation image; not the person or official content",
    startButton: "Start practice interview",
  },
  interview: {
    statusPill: "{visa} · Practice in progress",
    protocol: "Protocol: {visa}",
    muted: "🔇 Muted",
    readingEnabled: "🔊 Reading on",
    endButton: "End interview",
    realtimeAnalysis: "Live analysis",
    aiScanning: "AI scanning",
    metrics: { confidence: "Speaking confidence", fluency: "Fluency", emotion: "Emotion" },
    quickReview: "Quick answer review",
    answerTags: {
      complete: "Complete answer",
      tooShort: "Answer is too short",
      specificNumber: "Specific number included",
      clearDestination: "Clear destination",
      funding: "Funding plan included",
      timing: "Timing plan included",
      work: "Work situation included",
      family: "Home ties included",
    },
    tipsTitle: "Answer tips",
    tips: {
      funding: [
        { icon: "💰", text: "Mention the exact amount and source of funds" },
        { icon: "📄", text: "If you have bank statements or savings evidence, mention them" },
        { icon: "✅", text: "Say clearly whether you are paying yourself or receiving family support" },
      ],
      work: [
        { icon: "🏢", text: "Give the company name and your position" },
        { icon: "📅", text: "Mention that your leave has been approved" },
        { icon: "💼", text: "Stable work is strong evidence that you intend to return home" },
      ],
      ties: [
        { icon: "👨‍👩‍👧", text: "Mention specific family members; concrete details are more convincing" },
        { icon: "🏠", text: "Explain your work or life plans after returning home" },
        { icon: "🔗", text: "Specific responsibilities are more useful than general statements" },
      ],
      time: [
        { icon: "✈️", text: "Give a clear number of days, such as three weeks" },
        { icon: "🎫", text: "Mention your return ticket if it has already been booked" },
        { icon: "⏱️", text: "Your stay should match the purpose of your trip" },
      ],
      lodging: [
        { icon: "🏨", text: "Give the area or hotel name" },
        { icon: "📋", text: "A booking record adds credibility" },
        { icon: "📍", text: "Your lodging should fit the cities in your itinerary" },
      ],
      cities: [
        { icon: "🗺️", text: "List specific cities and describe the route" },
        { icon: "📅", text: "Say roughly how many days you will spend in each place" },
        { icon: "🎯", text: "A themed itinerary is more convincing, such as a cultural trip" },
      ],
      purpose: [
        { icon: "🎯", text: "Explain the main purpose of the trip with specific details" },
        { icon: "📋", text: "Planning ahead shows that you are prepared" },
        { icon: "💬", text: "Avoid only saying ‘I am going to have fun’; give real details" },
      ],
      general: [
        { icon: "💬", text: "Keep your answer concise and direct" },
        { icon: "👁️", text: "Stay natural instead of reciting a script" },
        { icon: "📌", text: "Keep your answer consistent with your visa materials" },
      ],
    },
    loading: "Loading…",
    consularOfficer: "CONSULAR OFFICER",
    avatarAnimation: "Voice animation",
    connectedStatus: "Live avatar connected",
    connectingStatus: "Connecting live avatar",
    fallbackStatus: "Voice animation mode",
    currentQuestion: "Current question",
    starting: "The interview is about to begin…",
    stopRecording: "Stop recording",
    startSpeaking: "Start speaking",
    viewReport: "View interview report →",
    responding: "Officer is responding…",
    recordingStatus: "Recording. Speak now… click the microphone to stop",
    transcriptTitle: "Interview record",
    transcriptDescription: "Text and voice answers are both kept",
    answerCountSuffix: "answers",
    transcriptEmpty: "Your questions and answers will appear here when the interview starts.",
    officerLabel: "Officer",
    applicantLabel: "You",
    listeningPlaceholder: "Listening to you…",
    answerPlaceholder: "Type an answer, Enter to send, Shift+Enter for a new line",
    stopAndSend: "Stop recording and send",
    voiceAnswer: "Voice answer",
    sendAnswer: "Send answer",
    engineRunning: "AI engine running",
    footerLabel: "{visa} visa simulation",
    unsupportedSpeechRecognition: "Speech recognition is not supported in this browser. Please use Chrome or Edge.",
  },
  report: {
    footerLabel: "{visa} visa simulation",
    title: "{visa} visa practice interview",
    overallScore: "Overall score",
    passProbability: "Pass likelihood:",
    completed: "Completed",
    modules: "modules",
    retry: "↺ Practice again",
    dimensionsTitle: "Skill dimensions",
    dimensions: { clarity: "Clarity", confidence: "Confidence", consistency: "Consistency", narrativeAlignment: "Narrative alignment" },
    insightsTitle: "AI insights",
    strengthsTitle: "✓ What came across clearly",
    improvementsTitle: "→ Practice tips",
    analysisTitle: "Question-by-question notes",
    analysisPrefix: "Note:",
    systemNormal: "System normal",
    reportGenerated: "Report generated",
    passLikelihood: { high: "High", medium: "Medium", low: "Low" },
    flagLabels: { strong: "Clear", weak: "Practise more", neutral: "Neutral" },
    fallback: {
      strengths: ["Your answers were generally fluent and communicative", "Some answers were direct and clear"],
      improvements: ["Practise describing your itinerary with specific details", "Practise explaining your source of funds in one or two clear sentences"],
      note: "The answer generally meets the requirement",
      topic: "Overall assessment",
      unanswered: "(No answer)",
    },
  },
  loadingReport: { title: "Generating your interview report…", description: "The AI is analyzing your answers. Please wait." },
  plan: {
    endingTopic: "Interview complete",
    endingMessage: "That concludes today's interview. Thank you for your time.",
    fallbackQuestions: ["What is the main purpose of your trip?", "What exactly will you do?", "Why did you choose this time?", "Which cities are you visiting?", "How long will you stay?", "Have you booked a return ticket?", "Where will you stay?", "Who will pay for the trip?", "What is your approximate budget?", "What do you do at home?", "Which company or organization do you work for?", "What will bring you back home after the trip?"],
  },
  visas: {
    us_b1b2: {
      short: "B1/B2",
      label: "U.S. B1/B2 visitor visa",
      description: "Tourism, family visits or short business trips",
      checklistItems: [
        { label: "Passport (valid for at least 6 months)", description: "Make sure your passport will not expire during the visa validity period" },
        { label: "DS-160 nonimmigrant visa application", description: "Completed online, with the confirmation page printed" },
        { label: "Interview appointment confirmation", description: "Appointment confirmation issued by the embassy or consulate" },
        { label: "Recent color passport photo", description: "Meets U.S. visa photo requirements (5×5 cm)" },
        { label: "Bank statements / proof of funds", description: "Savings or income evidence from the past 3–6 months" },
        { label: "Employment letter / business license", description: "Shows stable work or business ties at home" },
      ],
      plan: [
        { topic: "Trip purpose", question: "What are you going to the U.S. for?", required: ["detail"], followUp: "What exactly will you do there?" },
        { topic: "Itinerary", question: "Which cities will you visit?", required: ["city", "detail"], followUp: "Which city is your main destination?" },
        { topic: "Travel companions", question: "Who are you traveling with?", required: ["detail"], followUp: "What is your relationship with them?" },
        { topic: "Length of stay", question: "How long will you stay in the U.S.?", required: ["time"], followUp: "What are your exact travel dates?" },
        { topic: "Source of funds", question: "Who is paying for this trip?", required: ["money"], followUp: "What is your budget for the trip?" },
        { topic: "Work situation", question: "What do you do for work?", required: ["work", "detail"], followUp: "How long have you worked there?" },
        { topic: "Plans after returning", question: "What will you do after the trip?", required: ["ties", "detail"], followUp: "What brings you back home?" },
        { topic: "Travel history", question: "Have you traveled abroad before?", required: ["detail"], followUp: "Where did you go most recently?" },
      ],
    },
    us_f1: {
      short: "F-1",
      label: "U.S. F-1 student visa",
      description: "Degree or language study at a U.S. school",
      checklistItems: [
        { label: "Passport (valid for at least 6 months)", description: "Valid beyond your intended period of stay" },
        { label: "DS-160 confirmation page", description: "Completed online and printed" },
        { label: "Form I-20", description: "Issued by your school and signed by you" },
        { label: "SEVIS I-901 fee receipt", description: "Payment confirmation for the SEVIS fee" },
        { label: "Admission letter, transcripts and test scores", description: "Offer letter, degree certificates, TOEFL/IELTS or GRE scores" },
        { label: "Proof of funds for tuition and living costs", description: "Bank statements and your sponsor's income evidence" },
      ],
      plan: [
        { topic: "Study purpose", question: "Why do you want to study in the U.S.?", required: ["detail"], followUp: "Why not study this in your home country?" },
        { topic: "School", question: "Which school admitted you?", required: ["detail"], followUp: "Why did you choose this school?" },
        { topic: "Program", question: "What will you study?", required: ["detail"], followUp: "How does this program connect to what you studied before?" },
        { topic: "Academic background", question: "Where did you study before, and what?", required: ["work", "detail"], followUp: "What were your GPA and test scores?" },
        { topic: "Funding", question: "Who will pay for your tuition and living costs?", required: ["money"], followUp: "How much will the first year cost?" },
        { topic: "Sponsor", question: "What do your parents do for work?", required: ["work", "detail"], followUp: "What is their annual income?" },
        { topic: "Plans after graduation", question: "What will you do after you graduate?", required: ["ties", "detail"], followUp: "What kind of job do you plan to look for back home?" },
        { topic: "Travel history", question: "Have you been to the U.S. before?", required: ["detail"], followUp: "Have you applied for a U.S. visa before?" },
      ],
    },
    uk_visitor: {
      short: "UK Standard Visitor",
      label: "UK Standard Visitor visa",
      description: "Tourism, family visits or business in the UK",
      checklistItems: [
        { label: "Passport and previous passports", description: "Current passport plus old ones that show your travel history" },
        { label: "Online application and biometrics appointment", description: "Submitted on GOV.UK, with the visa centre booking" },
        { label: "Bank statements / proof of funds", description: "Statements from the past 6 months" },
        { label: "Employment letter and approved leave", description: "States your role, salary and the dates of your leave" },
        { label: "Travel plan and accommodation", description: "Planned itinerary and hotel or host details" },
        { label: "Invitation letter, if visiting someone", description: "From your host, with their UK status" },
      ],
      plan: [
        { topic: "Purpose of visit", question: "What is the purpose of your visit to the UK?", required: ["detail"], followUp: "What exactly will you do there?" },
        { topic: "Itinerary", question: "Which places in the UK will you visit?", required: ["city", "detail"], followUp: "Where will you spend most of your time?" },
        { topic: "Length of stay", question: "How long will you stay in the UK?", required: ["time"], followUp: "What are your exact travel dates?" },
        { topic: "Accommodation", question: "Where will you stay?", required: ["detail"], followUp: "Have you already booked it?" },
        { topic: "Funding", question: "How will you pay for the trip?", required: ["money"], followUp: "How much do you expect to spend?" },
        { topic: "Employment", question: "What is your job?", required: ["work", "detail"], followUp: "Has your employer approved your leave?" },
        { topic: "Ties to home", question: "What will make you return home after the visit?", required: ["ties", "detail"], followUp: "What commitments do you have at home?" },
        { topic: "Travel history", question: "Have you visited the UK or other countries before?", required: ["detail"], followUp: "Did you return on time after each trip?" },
      ],
    },
    schengen_tourist: {
      short: "Schengen tourist",
      label: "Schengen short-stay tourist visa",
      description: "Tourism in one or more Schengen countries",
      checklistItems: [
        { label: "Passport (valid 3 months after you leave)", description: "Issued within the last 10 years, with two blank pages" },
        { label: "Schengen application form and appointment", description: "Signed form for your main destination country" },
        { label: "Travel medical insurance", description: "Covers the whole Schengen area, at least €30,000" },
        { label: "Flight and hotel bookings", description: "Round-trip itinerary and accommodation for every night" },
        { label: "Bank statements / proof of funds", description: "Statements from the past 3–6 months" },
        { label: "Employment letter and approved leave", description: "Shows your job and that you will return to it" },
      ],
      plan: [
        { topic: "Trip purpose", question: "What is the purpose of your trip to Europe?", required: ["detail"], followUp: "What exactly have you planned?" },
        { topic: "Main destination", question: "Which country is your main destination?", required: ["city", "detail"], followUp: "How many nights will you spend there?" },
        { topic: "Route", question: "What is your route through Europe?", required: ["city", "detail"], followUp: "Where will you enter the Schengen area?" },
        { topic: "Length of stay", question: "How long will you stay in Europe?", required: ["time"], followUp: "What are your entry and exit dates?" },
        { topic: "Bookings and insurance", question: "Have you booked your hotels and travel insurance?", required: ["detail"], followUp: "How much does your insurance cover?" },
        { topic: "Funding", question: "Who is paying for this trip?", required: ["money"], followUp: "What is your budget?" },
        { topic: "Employment", question: "What do you do for work?", required: ["work", "detail"], followUp: "Has your leave been approved?" },
        { topic: "Return plans", question: "What will you do after you return?", required: ["ties", "detail"], followUp: "What do you need to be back for?" },
      ],
    },
  },
};

const zhCopy: InterviewCopy = {
  start: {
    navLabel: "模拟面试",
    badge: "AI 签证面试仿真 · 美国 · 英国 · 申根",
    titleLead: "一次模拟，",
    titleAccent: "少一份意外",
    description: "与 AI 领事官进行仿真对话练习，考察真实签证场景问题，面试结束后给出逐题评分与练习提示。",
    startButton: "▶ 开始模拟面试",
    stats: [
      { value: "AI", label: "仿真领事官" },
      { value: "逐题", label: "评估报告" },
      { value: "免费", label: "无限练习" },
    ],
    liveOfficer: "实时 · 领事官",
    protocol: "协议：B1/B2",
    currentQuestion: "当前问题",
    previewQuestion: "去美国做什么？",
    featuresLabel: "核心功能",
    features: [
      { icon: "👨‍💼", title: "真实口吻提问", description: "AI 采用领事官极简短句风格，模拟签证窗口真实问答压力，不引导、不解释、直接追问。" },
      { icon: "🎙️", title: "语音双向交互", description: "支持语音作答与 AI 朗读提问，全程沉浸练习，口语表达与反应速度同步提升。" },
      { icon: "📊", title: "逐题评估报告", description: "面试结束自动生成报告：综合评分、通过概率及逐题点评与练习提示。" },
    ],
    stepsLabel: "使用流程",
    steps: [
      { number: 1, title: "点击开始", description: "无需注册，直接进入 AI 仿真面试，全程免费使用。" },
      { number: 2, title: "语音 / 文字作答", description: "AI 按真实节奏逐题提问，支持语音回答。" },
      { number: 3, title: "查看详细报告", description: "自动生成综合评分报告，逐题点评并给出练习提示。" },
    ],
    readyTitle: "准备好了吗？",
    readyDescription: "面试只有一次机会，练习可以无数次。",
    readyButton: "立即开始 →",
    systemNormal: "系统正常",
    engineRunning: "AI 引擎运行中",
    footerLabel: "美国、英国、申根签证面试练习",
  },
  checklist: {
    back: "← 返回",
    stepOne: "面试准备",
    stepTwo: "2 选择面试官",
    title: "确认随身材料",
    description: "先选择要练习的签证类型，再勾选你会带去的文件。这里只做准备确认，不需要填写个人档案。",
    visaTitle: "签证类型",
    checked: "已确认",
    pending: "待确认",
    checkedCount: "已确认",
    nextButton: "下一步：选择面试官",
  },
  officer: {
    back: "← 返回材料确认",
    materialsConfirmed: "材料已确认",
    title: "你想和谁练习？",
    description: "每位面试官拥有不同节奏和追问习惯，报告使用同一套标准。",
    currentSelection: "当前选择：",
    interviewerSuffix: "面试官",
    pressure: "压力",
    simulationNotice: "AI 模拟形象，非本人或官方内容",
    startButton: "开始模拟面试",
  },
  interview: {
    statusPill: "{visa} · 模拟进行中",
    protocol: "协议：{visa}",
    muted: "🔇 已静音",
    readingEnabled: "🔊 朗读开启",
    endButton: "结束面试",
    realtimeAnalysis: "实时分析",
    aiScanning: "AI 扫描中",
    metrics: { confidence: "表达置信度", fluency: "流利程度", emotion: "情绪检测" },
    quickReview: "答题快评",
    answerTags: {
      complete: "回答完整",
      tooShort: "回答过于简短",
      specificNumber: "提及具体数字",
      clearDestination: "有明确目的地",
      funding: "提及费用安排",
      timing: "说明时间安排",
      work: "说明工作情况",
      family: "提及家庭牵挂",
    },
    tipsTitle: "答题小贴士",
    tips: {
      funding: [
        { icon: "💰", text: "建议提及具体金额和资金来源" },
        { icon: "📄", text: "如有银行流水或存款证明，主动说明" },
        { icon: "✅", text: "说清是自费还是家人资助" },
      ],
      work: [
        { icon: "🏢", text: "说出具体公司名称和您的职位" },
        { icon: "📅", text: "提一句请假已经获批" },
        { icon: "💼", text: "稳定的工作是回国意愿的有力证明" },
      ],
      ties: [
        { icon: "👨‍👩‍👧", text: "提及具体家庭成员，越真实越有说服力" },
        { icon: "🏠", text: "说明回国后有明确的工作或生活安排" },
        { icon: "🔗", text: "具体的责任牵挂比泛泛而谈更有效" },
      ],
      time: [
        { icon: "✈️", text: "给出明确天数，例如：打算待三周" },
        { icon: "🎫", text: "已订好回程机票的话，主动提出来" },
        { icon: "⏱️", text: "停留时间要和旅行目的匹配" },
      ],
      lodging: [
        { icon: "🏨", text: "说出具体住宿区域或酒店名称" },
        { icon: "📋", text: "有预订记录会大大增加可信度" },
        { icon: "📍", text: "住宿地点最好与行程城市一致" },
      ],
      cities: [
        { icon: "🗺️", text: "列出具体城市，说明大概路线" },
        { icon: "📅", text: "说明每个地方大概待几天" },
        { icon: "🎯", text: "有主题的行程更有说服力，例如文化游" },
      ],
      purpose: [
        { icon: "🎯", text: "说清楚旅行的主要目的，越具体越好" },
        { icon: "📋", text: "提前做过规划会显得更有备而来" },
        { icon: "💬", text: "避免只说【就是去玩】，给出真实细节" },
      ],
      general: [
        { icon: "💬", text: "回答要简洁直接，不要绕弯子" },
        { icon: "👁️", text: "保持自然，不要背稿子" },
        { icon: "📌", text: "回答要与您的签证材料保持一致" },
      ],
    },
    loading: "加载中…",
    consularOfficer: "领事官",
    avatarAnimation: "语音动画",
    connectedStatus: "实时数字人已连接",
    connectingStatus: "正在连接数字人",
    fallbackStatus: "语音动画模式",
    currentQuestion: "当前问题",
    starting: "面试即将开始…",
    stopRecording: "停止录音",
    startSpeaking: "开始说话",
    viewReport: "查看面试报告 →",
    responding: "官员正在回应…",
    recordingStatus: "录音中，请说话…点击麦克风停止",
    transcriptTitle: "面试记录",
    transcriptDescription: "文字和语音回答都会保留",
    answerCountSuffix: "答",
    transcriptEmpty: "面试开始后，问题和你的回答会显示在这里。",
    officerLabel: "面试官",
    applicantLabel: "你",
    listeningPlaceholder: "正在听你说话…",
    answerPlaceholder: "输入回答，Enter 发送，Shift+Enter 换行",
    stopAndSend: "停止录音并发送",
    voiceAnswer: "语音回答",
    sendAnswer: "发送回答",
    engineRunning: "AI 引擎运行中",
    footerLabel: "{visa}签证模拟",
    unsupportedSpeechRecognition: "您的浏览器不支持语音识别，请使用 Chrome 或 Edge。",
  },
  report: {
    footerLabel: "{visa}签证模拟",
    title: "{visa}签证模拟面试",
    overallScore: "综合评分",
    passProbability: "通过概率：",
    completed: "共完成",
    modules: "个模块",
    retry: "↺ 重新模拟",
    dimensionsTitle: "能力维度",
    dimensions: { clarity: "清晰度", confidence: "置信度", consistency: "一致性", narrativeAlignment: "叙述对齐" },
    insightsTitle: "AI 洞察",
    strengthsTitle: "✓ 表达清楚的地方",
    improvementsTitle: "→ 练习提示",
    analysisTitle: "逐题点评",
    analysisPrefix: "点评：",
    systemNormal: "系统正常",
    reportGenerated: "报告已生成",
    passLikelihood: { high: "高", medium: "中", low: "低" },
    flagLabels: { strong: "清楚", weak: "可多练", neutral: "中性" },
    fallback: {
      strengths: ["回答基本流畅，能够正常沟通", "部分问题回答较为直接清晰"],
      improvements: ["可以多练习具体的行程安排表述", "可以多练习用一两句话说清资金来源"],
      note: "回答基本符合要求",
      topic: "综合评估",
      unanswered: "（未回答）",
    },
  },
  loadingReport: { title: "正在生成面试报告…", description: "AI 正在分析您的回答，请稍候" },
  plan: {
    endingTopic: "结束",
    endingMessage: "好的，今天的面试到这里就结束了，感谢您的配合。",
    fallbackQuestions: ["这次去美国主要是什么打算？", "具体去做什么？", "为什么选这个时间去？", "计划去哪些城市？", "打算在美国待多长时间？", "回程机票订了吗？", "住宿安排好了吗？", "这次费用自己出还是有人资助？", "大概预算多少？", "目前在国内做什么工作？", "在哪家公司或机构？", "家里还有什么牵挂，回国后有什么安排？"],
  },
  visas: {
    us_b1b2: {
      short: "B1/B2",
      label: "美国 B1/B2 访问签证",
      description: "旅游、探亲或短期商务",
      checklistItems: [
        { label: "护照（有效期 6 个月以上）", description: "确保护照在签证有效期内不会过期" },
        { label: "DS-160 非移民签证申请表", description: "已在线填写并打印确认页" },
        { label: "面试预约确认函", description: "大使馆或领事馆出具的预约确认文件" },
        { label: "近期白底彩色证件照", description: "符合美国签证照片要求（5×5cm）" },
        { label: "银行流水 / 资金证明", description: "近 3–6 个月的存款或收入证明" },
        { label: "在职证明 / 营业执照", description: "证明您在国内有稳定的工作或业务" },
      ],
      plan: [
        { topic: "赴美目的", question: "你去美国做什么？", required: ["detail"], followUp: "具体做什么？" },
        { topic: "旅行安排", question: "打算去哪些城市？", required: ["city", "detail"], followUp: "最主要去哪个城市？" },
        { topic: "同行人员", question: "和谁一起去？", required: ["detail"], followUp: "你们是什么关系？" },
        { topic: "停留时间", question: "准备在美国待多久？", required: ["time"], followUp: "具体哪天去、哪天回？" },
        { topic: "费用来源", question: "这次费用谁出？", required: ["money"], followUp: "大约准备多少预算？" },
        { topic: "工作情况", question: "你现在做什么工作？", required: ["work", "detail"], followUp: "在那里工作多久了？" },
        { topic: "回国安排", question: "旅行结束后回来做什么？", required: ["ties", "detail"], followUp: "国内有什么让你一定要回来？" },
        { topic: "出境记录", question: "以前出过国吗？", required: ["detail"], followUp: "最近一次去了哪里？" },
      ],
    },
    us_f1: {
      short: "F-1",
      label: "美国 F-1 学生签证",
      description: "赴美读学位或语言课程",
      checklistItems: [
        { label: "护照（有效期 6 个月以上）", description: "有效期覆盖计划停留时间" },
        { label: "DS-160 确认页", description: "已在线填写并打印" },
        { label: "I-20 表格", description: "学校签发，本人已签字" },
        { label: "SEVIS I-901 缴费收据", description: "SEVIS 费用的付款确认" },
        { label: "录取信、成绩单和考试成绩", description: "录取通知、学位证书、托福/雅思或 GRE 成绩" },
        { label: "学费和生活费资金证明", description: "银行流水及资助人收入证明" },
      ],
      plan: [
        { topic: "留学目的", question: "为什么想去美国读书？", required: ["detail"], followUp: "为什么不在国内读？" },
        { topic: "录取学校", question: "你被哪所学校录取了？", required: ["detail"], followUp: "为什么选这所学校？" },
        { topic: "所读专业", question: "去读什么专业？", required: ["detail"], followUp: "这个专业和你之前学的有什么关系？" },
        { topic: "学业背景", question: "你之前在哪里读书，学什么？", required: ["work", "detail"], followUp: "GPA 和语言成绩是多少？" },
        { topic: "费用来源", question: "学费和生活费谁出？", required: ["money"], followUp: "第一年大概要花多少钱？" },
        { topic: "资助人", question: "你父母做什么工作？", required: ["work", "detail"], followUp: "他们一年收入大概多少？" },
        { topic: "毕业计划", question: "毕业后打算做什么？", required: ["ties", "detail"], followUp: "回国想找什么工作？" },
        { topic: "赴美记录", question: "以前去过美国吗？", required: ["detail"], followUp: "以前申请过美国签证吗？" },
      ],
    },
    uk_visitor: {
      short: "英国访客",
      label: "英国标准访客签证",
      description: "赴英旅游、探亲或商务访问",
      checklistItems: [
        { label: "护照及旧护照", description: "现有护照和能体现出行记录的旧护照" },
        { label: "在线申请表和生物信息预约", description: "已在 GOV.UK 提交，并预约签证中心" },
        { label: "银行流水 / 资金证明", description: "近 6 个月的流水" },
        { label: "在职证明和准假证明", description: "写明职位、收入和请假日期" },
        { label: "行程安排和住宿", description: "计划行程及酒店或接待人信息" },
        { label: "邀请函（探亲访友时）", description: "由邀请人出具，注明其在英身份" },
      ],
      plan: [
        { topic: "访问目的", question: "这次去英国做什么？", required: ["detail"], followUp: "具体有什么安排？" },
        { topic: "行程安排", question: "打算去英国哪些地方？", required: ["city", "detail"], followUp: "主要待在哪个城市？" },
        { topic: "停留时间", question: "准备在英国待多久？", required: ["time"], followUp: "具体哪天入境、哪天离开？" },
        { topic: "住宿安排", question: "在英国住在哪里？", required: ["detail"], followUp: "已经订好了吗？" },
        { topic: "费用来源", question: "这次旅行的费用谁承担？", required: ["money"], followUp: "大概准备花多少钱？" },
        { topic: "工作情况", question: "你现在做什么工作？", required: ["work", "detail"], followUp: "公司批准你请假了吗？" },
        { topic: "国内约束", question: "什么让你访问结束后一定回国？", required: ["ties", "detail"], followUp: "国内有哪些需要你回来的事？" },
        { topic: "出行记录", question: "以前去过英国或其他国家吗？", required: ["detail"], followUp: "每次都按时回国了吗？" },
      ],
    },
    schengen_tourist: {
      short: "申根旅游",
      label: "申根短期旅游签证",
      description: "在一个或多个申根国家旅游",
      checklistItems: [
        { label: "护照（离境后仍有 3 个月有效期）", description: "10 年内签发，至少两页空白页" },
        { label: "申根申请表和预约", description: "向主要目的国递交，本人已签字" },
        { label: "旅行医疗保险", description: "覆盖整个申根区，保额不低于 3 万欧元" },
        { label: "机票和酒店预订", description: "往返行程，每晚都有住宿" },
        { label: "银行流水 / 资金证明", description: "近 3–6 个月的流水" },
        { label: "在职证明和准假证明", description: "证明你的工作及回国后复工" },
      ],
      plan: [
        { topic: "出行目的", question: "这次去欧洲做什么？", required: ["detail"], followUp: "具体有什么安排？" },
        { topic: "主要目的国", question: "你主要待在哪个国家？", required: ["city", "detail"], followUp: "在那里住几晚？" },
        { topic: "行程路线", question: "你的行程路线是怎样的？", required: ["city", "detail"], followUp: "从哪个国家入境申根区？" },
        { topic: "停留时间", question: "一共在欧洲待多久？", required: ["time"], followUp: "具体哪天入境、哪天离开？" },
        { topic: "预订与保险", question: "酒店和旅行保险办好了吗？", required: ["detail"], followUp: "保险保额是多少？" },
        { topic: "费用来源", question: "这次费用谁承担？", required: ["money"], followUp: "大概预算多少？" },
        { topic: "工作情况", question: "你现在做什么工作？", required: ["work", "detail"], followUp: "请假批下来了吗？" },
        { topic: "回国安排", question: "回国后有什么安排？", required: ["ties", "detail"], followUp: "国内有什么需要你按时回来？" },
      ],
    },
  },
};

export const INTERVIEW_COPY: Record<InterfaceLocale, InterviewCopy> = { en: enCopy, zh: zhCopy };

export function getInterviewCopy(locale: InterfaceLocale): InterviewCopy {
  return INTERVIEW_COPY[locale];
}

export function withVisa(template: string, visa: InterviewVisaCopy): string {
  return template.replace("{visa}", visa.short);
}

export function buildInterviewPlan(visaType: InterviewVisaType, locale: InterfaceLocale): InterviewStepCopy[] {
  return getInterviewCopy(locale).visas[visaType].plan;
}

const CITY_PATTERN = /纽约|洛杉矶|旧金山|芝加哥|波士顿|拉斯维加斯|西雅图|华盛顿|迈阿密|奥兰多|夏威夷|伦敦|爱丁堡|曼彻斯特|牛津|剑桥|巴黎|罗马|米兰|威尼斯|佛罗伦萨|巴塞罗那|马德里|柏林|慕尼黑|阿姆斯特丹|维也纳|布拉格|苏黎世|日内瓦|里斯本|英国|英格兰|苏格兰|法国|意大利|西班牙|德国|瑞士|荷兰|奥地利|捷克|葡萄牙|希腊|城市|new york|los angeles|san francisco|chicago|boston|las vegas|seattle|washington|miami|orlando|hawaii|london|edinburgh|manchester|oxford|cambridge|paris|rome|milan|venice|florence|barcelona|madrid|berlin|munich|amsterdam|vienna|prague|zurich|geneva|lisbon|england|scotland|france|italy|spain|germany|switzerland|netherlands|austria|czech|portugal|greece|city|cities/i;

/** Chinese packs more into each character, so it is measured in characters and English in words. */
function isDetailed(text: string) {
  if (/\p{Script=Han}/u.test(text)) return text.replace(/[\s\p{P}]/gu, "").length >= 12;
  return text.split(/\s+/).filter(Boolean).length >= 6;
}

function answerHasRequirement(answer: string, requirement: InterviewRequired) {
  const text = answer.trim();
  if (requirement === "detail") return isDetailed(text);
  if (requirement === "city") return CITY_PATTERN.test(text);
  if (requirement === "time") return /\d|天|周|月|号|日期|时间|行程|回程|机票|day|days|week|weeks|month|months|date|itinerary|return flight|ticket|stay/i.test(text);
  if (requirement === "money") return /\d|美元|美金|英镑|欧元|人民币|费用|预算|存款|银行|流水|工资|收入|资助|自费|钱|usd|dollar|pound|euro|money|budget|savings|bank|income|salary|fund|self[- ]?funded|pay/i.test(text);
  if (requirement === "work") return /工作|公司|单位|机构|职位|老板|上班|请假|学生|学校|大学|业务|生意|work|company|organization|position|boss|employed|leave|student|school|university|college|business|job/i.test(text);
  return /家人|父母|孩子|妻子|丈夫|配偶|家庭|房子|工作|公司|学校|回国|回来|项目|family|parents|children|wife|husband|spouse|home|house|work|company|school|return|project|responsibilit|career/i.test(text);
}

/** Whether the applicant's answer leaves out what this step is checking. */
export function needsFollowUp(answer: string, step: InterviewStepCopy) {
  if (answer.trim().length < 8) return true;
  return step.required.some((requirement) => !answerHasRequirement(answer, requirement));
}

export type MainStepDirective = { question: string; topic: string; alternative?: string; answered?: string };

/**
 * Directive for moving on to a plan step. Cities and dates are concrete enough to spot in earlier
 * answers; when they are all there already, the officer gets those answers and is told to ask something else.
 */
export function mainStepDirective(step: InterviewStepCopy, earlierAnswers: string[]): MainStepDirective {
  const concrete = step.required.filter((requirement) => requirement === "city" || requirement === "time");
  const known = earlierAnswers.filter((answer) => concrete.some((requirement) => answerHasRequirement(answer, requirement)));
  const answered = concrete.length > 0
    && concrete.every((requirement) => known.some((answer) => answerHasRequirement(answer, requirement)));
  return answered
    ? { question: step.question, topic: step.topic, answered: known.join(" / ") }
    : { question: step.question, topic: step.topic, alternative: step.followUp };
}

// Female voice names across Windows, macOS, Chrome and Edge; anything else is treated as male.
const FEMALE_VOICE = /xiaoxiao|xiaoyi|xiaohan|huihui|yaoyao|tingting|meijia|sinji|aria|jenny|zira|hazel|susan|libby|sonia|samantha|karen|moira|tessa|victoria|female|女/i;

/**
 * The browser voice for the officer: the interview language and the officer's
 * gender, preferring the exact accent (en-US over en-GB).
 */
export function pickOfficerVoice<V extends { name: string; lang: string }>(voices: V[], lang: string, gender: "male" | "female"): V | undefined {
  const normalize = (value: string) => value.toLowerCase().replace("_", "-");
  const target = normalize(lang);
  const sameLanguage = voices.filter((voice) => normalize(voice.lang).startsWith(target.slice(0, 2)));
  const fits = (voice: V) => FEMALE_VOICE.test(voice.name) === (gender === "female");
  return sameLanguage.find((voice) => normalize(voice.lang) === target && fits(voice))
    ?? sameLanguage.find(fits)
    ?? sameLanguage.find((voice) => normalize(voice.lang) === target)
    ?? sameLanguage[0];
}
