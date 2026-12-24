import { NextResponse } from "next/server";
import { sendSlackNotification } from "@/lib/slack";
import { appendToSheet, saveSlackThread } from "@/lib/sheets";
import { PRIVACY_CONSENT } from "@/lib/privacy";

// 첨부파일: 화면 안내와 같은 기준을 서버에서도 확인 (화면 검사는 우회 가능)
const ALLOWED_FILE_EXTENSIONS = ["pdf", "jpg", "jpeg", "png", "ai", "psd", "zip"];
const MAX_FILE_BYTES = 10 * 1024 * 1024;

// 같은 IP에서 짧은 시간에 반복 신청하는 스팸 방지 (컨테이너 1대 기준 메모리 카운터)
const RATE_WINDOW_MS = 10 * 60 * 1000;
const RATE_MAX = 10;
const recentByIp = new Map<string, number[]>();

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  const hits = (recentByIp.get(ip) || []).filter((t) => now - t < RATE_WINDOW_MS);
  hits.push(now);
  recentByIp.set(ip, hits);
  if (recentByIp.size > 5000) {
    for (const [k, v] of recentByIp) if (v.every((t) => now - t >= RATE_WINDOW_MS)) recentByIp.delete(k);
  }
  return hits.length > RATE_MAX;
}

export async function POST(request: Request) {
  const ip = (request.headers.get("x-forwarded-for") || "").split(",")[0].trim() ||
    request.headers.get("x-real-ip") || "unknown";
  if (isRateLimited(ip)) {
    return NextResponse.json(
      { error: "신청이 너무 많이 접수되었습니다. 잠시 후 다시 시도해 주세요." },
      { status: 429 }
    );
  }

  try {
    const formData = await request.formData();

    const data = {
      companyName: formData.get("companyName") as string,
      contactName: formData.get("contactName") as string,
      phone: formData.get("phone") as string,
      email: formData.get("email") as string,
      address: [formData.get("address"), formData.get("addressDetail")].filter(Boolean).join(" "),
      partnerCode: formData.get("partnerCode") as string,
      purpose: formData.get("purpose") as string,
      quantity: formData.get("quantity") as string,
      deadline: formData.get("deadline") as string,
      notes: (formData.get("notes") as string) || "",
      phoneCallRequest: formData.get("phoneCallRequest") as string,
    };

    // 필수 필드 검증
    const required = ["companyName", "contactName", "phone", "email", "address", "partnerCode", "purpose", "quantity", "phoneCallRequest"] as const;
    for (const field of required) {
      if (!data[field]?.trim()) {
        return NextResponse.json(
          { error: `${field} 항목은 필수입니다.` },
          { status: 400 }
        );
      }
    }

    // 개인정보 수집·이용 동의 (필수) — 화면 검증을 우회한 요청도 차단
    if (formData.get("privacyConsent") !== "동의") {
      return NextResponse.json(
        { error: "개인정보 수집·이용에 동의해 주세요." },
        { status: 400 }
      );
    }
    const privacyConsent = `동의 (v${PRIVACY_CONSENT.VERSION})`;

    const file = formData.get("file") as File | null;
    let fileName: string | undefined;
    let fileData: string | undefined;
    let fileMimeType: string | undefined;
    if (file && file.size > 0) {
      const ext = file.name.split(".").pop()?.toLowerCase() || "";
      if (!ALLOWED_FILE_EXTENSIONS.includes(ext)) {
        return NextResponse.json(
          { error: "첨부파일은 PDF, JPG, PNG, AI, PSD, ZIP 형식만 가능합니다." },
          { status: 400 }
        );
      }
      if (file.size > MAX_FILE_BYTES) {
        return NextResponse.json(
          { error: "첨부파일은 최대 10MB까지 가능합니다." },
          { status: 400 }
        );
      }
      const buffer = Buffer.from(await file.arrayBuffer());
      fileName = file.name;
      fileMimeType = file.type || "application/octet-stream";
      fileData = buffer.toString("base64");
    }

    // Google Sheets 저장
    const row = await appendToSheet({ ...data, privacyConsent, fileName, fileData, fileMimeType });

    // Slack 알림 (봇 토큰 또는 웹훅 URL이 설정된 경우에만)
    // 시트 저장은 이미 끝났으므로 알림 실패로 신청 자체를 실패 처리하지 않음 (중복 재신청 방지)
    try {
      const thread = await sendSlackNotification({ ...data, fileName });
      // 지연 리마인드가 이 메시지의 스레드 댓글로 달리도록 시트에 ts 기록
      if (thread && row) await saveSlackThread(row, thread.ts, data.companyName);
    } catch (error) {
      console.error("Slack notification error:", error instanceof Error ? error.message : error);
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Submit error:", error instanceof Error ? error.message : error);
    return NextResponse.json(
      { error: "신청 처리 중 오류가 발생했습니다." },
      { status: 500 }
    );
  }
}
