// Consent text shown before a household is saved (AH-10).
// Changing the wording means adding a new version, never editing an old one:
// each Consent row stores the version that was read out.

export const CONSENT_TEXT = {
  v1: {
    en: [
      "We will keep your family's names, area and phone number so we can plan aid and avoid registering you twice.",
      "Only our team can see them. We do not share them with anyone else.",
      "You can ask us to stop using them at any time.",
    ],
    ar: [
      "سنحتفظ بأسماء أفراد عائلتك ومنطقتك ورقم هاتفك لكي نخطط لتوزيع المساعدات ولكي لا نسجّلكم مرتين.",
      "فريقنا فقط يستطيع رؤيتها، ولا نشاركها مع أي جهة أخرى.",
      "يمكنك أن تطلب منا التوقف عن استخدامها في أي وقت.",
    ],
  },
} as const;

export type ConsentVersion = keyof typeof CONSENT_TEXT;

export const CURRENT_CONSENT_VERSION: ConsentVersion = "v1";
