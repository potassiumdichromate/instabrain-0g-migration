interface InvitePageProps {
  params: Promise<{
    code: string;
  }>;
}

const getDownloadUrl = () => {
  return process.env.MIRROR_APP_STORE_URL
    ?? process.env.MIRROR_TESTFLIGHT_URL
    ?? process.env.NEXT_PUBLIC_MIRROR_APP_STORE_URL
    ?? process.env.NEXT_PUBLIC_MIRROR_TESTFLIGHT_URL
    ?? '';
};

export default async function InvitePage({ params }: InvitePageProps) {
  const { code } = await params;
  const inviteCode = decodeURIComponent(code).trim().toUpperCase();
  const downloadUrl = getDownloadUrl();

  return (
    <main className="min-h-screen bg-[#0d0f0e] text-[#f4f1e8]">
      <section className="mx-auto flex min-h-screen w-full max-w-xl flex-col justify-center px-6 py-12">
        <p className="text-xs font-semibold tracking-[0.18em] text-[#20c997]">
          MIRROR INVITE
        </p>
        <h1 className="mt-4 text-4xl font-semibold leading-tight text-white">
          你的朋友邀請你一起練習面試
        </h1>
        <p className="mt-5 text-base leading-7 text-[#c9d3cb]">
          下載 Mirror 後，在「我的」裡輸入這組邀請碼。完成 onboarding 後，你會獲得 200 credits。
        </p>

        <div className="mt-8 border border-[#26352d] bg-[#141a17] p-5">
          <p className="text-xs font-medium text-[#8ea497]">邀請碼</p>
          <p className="mt-2 break-all font-mono text-4xl font-bold tracking-[0.08em] text-[#20c997]">
            {inviteCode}
          </p>
        </div>

        {downloadUrl ? (
          <a
            href={downloadUrl}
            className="mt-6 inline-flex h-12 items-center justify-center bg-[#20c997] px-5 text-sm font-semibold text-[#07110c]"
          >
            下載 Mirror
          </a>
        ) : (
          <p className="mt-6 border border-[#3b3125] bg-[#1b1712] p-4 text-sm leading-6 text-[#e6c58d]">
            App 下載連結尚未設定。請先保留邀請碼，安裝 Mirror 後再回到「我的」套用。
          </p>
        )}

        <p className="mt-8 text-xs leading-5 text-[#7d8b82]">
          邀請獎勵會在完成 onboarding 後發放。分享連結本身不會直接產生 credits。
        </p>
      </section>
    </main>
  );
}
