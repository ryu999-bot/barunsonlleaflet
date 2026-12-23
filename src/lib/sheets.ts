interface LeafletRow {
  companyName: string;
  contactName: string;
  phone: string;
  email: string;
  address: string;
  partnerCode: string;
  purpose: string;
  quantity: string;
  deadline: string;
  notes: string;
  phoneCallRequest: string;
  privacyConsent: string;
  fileName?: string;
  fileData?: string;
  fileMimeType?: string;
}

// Apps Script 웹앱 호출 (POST → 302 리다이렉트 → GET으로 결과 수신)
async function callAppsScript(body: Record<string, unknown>): Promise<string> {
  const url = process.env.GOOGLE_APPS_SCRIPT_URL;
  if (!url) throw new Error("GOOGLE_APPS_SCRIPT_URL 환경변수가 없습니다");
  // Apps Script가 이 서버에서 온 요청인지 확인하는 공유 토큰 (스크립트 속성 SUBMIT_TOKEN과 같은 값)
  const payload = JSON.stringify({ ...body, token: process.env.GOOGLE_APPS_SCRIPT_TOKEN || "" });
  const headers = {
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(payload).toString(),
  };

  // 1단계: Apps Script로 POST → 302 리다이렉트 받기
  const res = await fetch(url, {
    method: "POST",
    headers,
    body: payload,
    redirect: "manual",
  });

  if (res.status !== 302) {
    throw new Error(`Google Sheets 1단계 실패: ${res.status}`);
  }

  const redirectUrl = res.headers.get("location");
  if (!redirectUrl) {
    throw new Error("Google Sheets 리다이렉트 URL 없음");
  }

  // 2단계: 리다이렉트 URL로 GET 요청 (body 없이)
  const res2 = await fetch(redirectUrl, {
    method: "GET",
  });

  const text = await res2.text().catch(() => "");

  if (text.includes("TypeError") || text.includes("Error")) {
    throw new Error(`Google Sheets 저장 실패: ${text.substring(0, 200)}`);
  }
  return text;
}

/** 시트에 신청 행을 추가하고, 기록된 행 번호를 반환 (구버전 스크립트면 null) */
export async function appendToSheet(data: LeafletRow): Promise<number | null> {
  const text = await callAppsScript({ ...data });
  let out: { success?: boolean; row?: number; error?: string };
  try {
    out = JSON.parse(text);
  } catch {
    return null;
  }
  // 토큰 불일치 등으로 거절되면 신청 실패로 처리 (조용히 성공 처리되지 않도록)
  if (out.success === false) throw new Error(`Google Sheets 저장 거절: ${out.error}`);
  const row = Number(out.row);
  return Number.isInteger(row) && row > 1 ? row : null;
}

/** 신청 행에 Slack 알림 메시지 ts 기록 (지연 리마인드를 스레드 댓글로 달기 위함) */
export async function saveSlackThread(row: number, ts: string, companyName: string) {
  const text = await callAppsScript({ action: "setSlackThread", row, ts, companyName });
  const out = JSON.parse(text) as { success?: boolean; error?: string };
  if (!out.success) throw new Error(`Slack 스레드 기록 실패: ${out.error}`);
}
