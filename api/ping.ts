export default function handler(_req: any, res: any) {
  // Không trả thông tin môi trường máy chủ ra ngoài
  res.setHeader?.("Cache-Control", "no-store");
  res.status(200).json({ status: "alive", time: new Date().toISOString() });
}
