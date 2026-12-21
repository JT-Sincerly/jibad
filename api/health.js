export default function handler(req, res) {
  res.setHeader("Content-Type", "application/json");
  if (req.method !== "GET") {
    return res.status(405).json({
      success: false,
      message: "Method not allowed"
    });
  }
  return res.status(200).json({
    success: true,
    project: "JIBAD",
    service: "Backend API",
    status: "Running",
    message: "Welcome to the JIBAD backend!"
  });
}
