// Hume AI Expression Measurement via REST API
// More stable than SDK which has frequent type changes

export async function analyzeEmotion(audioBase64: string): Promise<Record<string, number>> {
  const apiKey = process.env.HUME_API_KEY;
  if (!apiKey) throw new Error("HUME_API_KEY not set");

  // Start inference job
  const formData = new FormData();
  const blob = new Blob([Buffer.from(audioBase64, "base64")], { type: "audio/webm" });
  formData.append("file", blob, "recording.webm");
  formData.append("json", JSON.stringify({ models: { prosody: {} } }));

  const startRes = await fetch("https://api.hume.ai/v0/batch/jobs", {
    method: "POST",
    headers: { "X-Hume-Api-Key": apiKey },
    body: formData,
  });

  if (!startRes.ok) {
    throw new Error(`Hume job start failed: ${startRes.status}`);
  }

  const { job_id } = await startRes.json();

  // Poll for completion (max 30s)
  for (let i = 0; i < 15; i++) {
    await new Promise((r) => setTimeout(r, 2000));

    const statusRes = await fetch(`https://api.hume.ai/v0/batch/jobs/${job_id}`, {
      headers: { "X-Hume-Api-Key": apiKey },
    });
    const status = await statusRes.json();

    if (status.state?.status === "COMPLETED") {
      // Get predictions
      const predRes = await fetch(`https://api.hume.ai/v0/batch/jobs/${job_id}/predictions`, {
        headers: { "X-Hume-Api-Key": apiKey },
      });
      const predictions = await predRes.json();

      const emotions: Record<string, number> = {};
      const emotionList =
        predictions?.[0]?.results?.predictions?.[0]?.models?.prosody
          ?.grouped_predictions?.[0]?.predictions?.[0]?.emotions;

      if (emotionList) {
        emotionList
          .sort((a: { score: number }, b: { score: number }) => b.score - a.score)
          .slice(0, 8)
          .forEach((e: { name: string; score: number }) => {
            emotions[e.name] = Math.round(e.score * 100) / 100;
          });
      }

      return emotions;
    }

    if (status.state?.status === "FAILED") {
      throw new Error("Hume job failed");
    }
  }

  throw new Error("Hume job timed out");
}
