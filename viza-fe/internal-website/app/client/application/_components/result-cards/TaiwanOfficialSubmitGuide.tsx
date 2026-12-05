"use client";

/**
 * Step-by-step guide for the Taiwan National Immigration Agency entry-permit
 * page the applicant opens from the VIZA handoff. VIZA has already filled
 * every field and uploaded every file; only the final CAPTCHA and the
 * official "確認資料" click are left for the applicant. Text only (no
 * screenshots yet).
 */
const STEPS = [
  {
    zh: "打开的是台湾移民署（內政部移民署）的入境许可申请页，VIZA 已经帮你填好所有资料并上传了文件。往下滚动，逐项核对。",
    en: "The page is the Taiwan National Immigration Agency entry-permit application. VIZA has already filled in every answer and uploaded your files. Scroll down and check each item.",
  },
  {
    zh: "滚到页面最底部，在 “驗證碼” 输入框里输入图片中的字符。看不清可以点 “換下一組” 换一张。",
    en: "At the bottom of the page, type the characters from the image into the “驗證碼” (verification code) box. Click “換下一組” for a new image if it is hard to read.",
  },
  {
    zh: "由你本人点击 “確認資料”。这一步会把申请正式送交移民署，送出后无法修改。",
    en: "Click “確認資料” (confirm) yourself. This sends the application to the Immigration Agency and it cannot be changed afterwards.",
  },
  {
    zh: "成功后官网会显示申请案号，请截图或记下来。VIZA 这里会自动更新为已提交。之后的审核和后续步骤，请按官网页面上的说明办理。",
    en: "The official site then shows your application (case) number; take a screenshot or note it down. This page updates to submitted automatically. Follow the official instructions on that page for review and any later steps.",
  },
] as const;

export function TaiwanOfficialSubmitGuide({ isZh }: { isZh: boolean }) {
  return (
    <section className="space-y-4 rounded-md border border-input bg-background p-4" aria-label={isZh ? "官网操作教程" : "Official site guide"}>
      <div className="space-y-1">
        <h3 className="text-sm font-semibold text-foreground">
          {isZh ? "在台湾移民署官网怎么操作" : "What to do on the Taiwan official site"}
        </h3>
        <p className="text-xs leading-relaxed text-muted-foreground">
          {isZh
            ? "官网页面是繁体中文，而且是远程打开的，点击和滚动会有一点延迟，请耐心操作。"
            : "The official page is in Traditional Chinese and runs remotely, so clicks and scrolling are a little delayed."}
        </p>
      </div>
      <ol className="space-y-3">
        {STEPS.map((step, index) => (
          <li key={step.en} className="text-sm leading-relaxed text-foreground">
            <span className="mr-2 inline-flex h-5 w-5 items-center justify-center rounded-full bg-brand-500 text-xs font-semibold text-white">
              {index + 1}
            </span>
            {isZh ? step.zh : step.en}
          </li>
        ))}
      </ol>
    </section>
  );
}
