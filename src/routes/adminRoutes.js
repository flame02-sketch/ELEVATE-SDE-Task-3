const express = require("express");
const jwt = require("jsonwebtoken");
const { runQuery, getRow, getAll } = require("../db");
const { requireAdmin } = require("../middleware/auth");

const router = express.Router();

function normalizeId(rawId, prefix) {
  if (!rawId || typeof rawId !== "string") return null;
  const cleaned = rawId.trim().toUpperCase().replace(/^#/, "");
  return cleaned.startsWith(`${prefix}-`) ? `#${cleaned}` : `#${prefix}-${cleaned}`;
}

async function generateNextCertificateId() {
  const row = await getRow("SELECT COUNT(*) AS count FROM certificates");
  const nextNum = (row ? row.count : 0) + 1;
  return `#CERT-${String(nextNum).padStart(4, "0")}`;
}

// POST /api/admin/login
router.post("/login", (req, res) => {
  const { username, password } = req.body || {};
  const expectedUser = process.env.ADMIN_USERNAME || "admin";
  const expectedPass = process.env.ADMIN_PASSWORD || "admin";

  if (!username || !password) {
    return res.status(400).json({ error: "Username and password are required." });
  }

  if (username !== expectedUser || password !== expectedPass) {
    return res.status(401).json({ error: "Invalid admin credentials." });
  }

  const token = jwt.sign(
    { username, role: "admin" },
    process.env.JWT_SECRET || "dev-secret",
    { expiresIn: "8h" }
  );

  return res.json({
    message: "Login successful.",
    token,
    expiresIn: "8h"
  });
});

// All routes below require a valid admin JWT
router.use(requireAdmin);

// GET /api/admin/applications
router.get("/applications", async (req, res, next) => {
  try {
    const rows = await getAll(
      `SELECT application_id, name, phone, gender, city, state, status, rejection_reason, submitted_at, updated_at
       FROM applications
       ORDER BY id DESC`
    );

    return res.json({
      applications: rows.map((r) => ({
        applicationId: r.application_id,
        name: r.name,
        phone: r.phone,
        gender: r.gender,
        city: r.city,
        state: r.state,
        status: r.status,
        rejectionReason: r.rejection_reason,
        submittedAt: r.submitted_at,
        updatedAt: r.updated_at
      }))
    });
  } catch (err) {
    return next(err);
  }
});

// POST /api/admin/applications/:applicationId/approve (Issue Certificate)
router.post("/applications/:applicationId/approve", async (req, res, next) => {
  try {
    const formattedId = normalizeId(req.params.applicationId, "APP");
    const appRow = await getRow(
      `SELECT * FROM applications
       WHERE UPPER(application_id) = UPPER(?) OR UPPER(application_id) = UPPER(?)`,
      [req.params.applicationId.trim(), formattedId]
    );

    if (!appRow) {
      return res.status(404).json({ error: "Application not found." });
    }

    if (appRow.status === "Rejected") {
      return res.status(409).json({ error: "Rejected applications cannot be approved." });
    }

    const existingCert = await getRow(
      "SELECT certificate_id, issued_on, status FROM certificates WHERE application_id = ?",
      [appRow.application_id]
    );

    if (existingCert) {
      return res.status(409).json({
        error: "Certificate has already been issued for this application.",
        certificateId: existingCert.certificate_id
      });
    }

    const now = new Date().toISOString();
    const certificateId = await generateNextCertificateId();

    await runQuery(
      "UPDATE applications SET status = 'Approved', updated_at = ? WHERE application_id = ?",
      [now, appRow.application_id]
    );

    await runQuery(
      `INSERT INTO certificates
        (certificate_id, application_id, name, phone, city, state, issued_on, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'Valid')`,
      [certificateId, appRow.application_id, appRow.name, appRow.phone, appRow.city, appRow.state, now]
    );

    return res.status(201).json({
      message: "Application approved and certificate issued.",
      applicationId: appRow.application_id,
      certificate: {
        certificateId,
        name: appRow.name,
        phone: appRow.phone,
        city: appRow.city,
        state: appRow.state,
        issuedOn: now,
        status: "Valid"
      }
    });
  } catch (err) {
    return next(err);
  }
});

// POST /api/admin/applications/:applicationId/reject
router.post("/applications/:applicationId/reject", async (req, res, next) => {
  try {
    const formattedId = normalizeId(req.params.applicationId, "APP");
    const appRow = await getRow(
      `SELECT * FROM applications
       WHERE UPPER(application_id) = UPPER(?) OR UPPER(application_id) = UPPER(?)`,
      [req.params.applicationId.trim(), formattedId]
    );

    if (!appRow) {
      return res.status(404).json({ error: "Application not found." });
    }

    if (appRow.status === "Approved") {
      return res.status(409).json({
        error: "Approved applications cannot be rejected; revoke the certificate instead."
      });
    }

    const now = new Date().toISOString();
    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : null;

    await runQuery(
      `UPDATE applications
       SET status = 'Rejected', rejection_reason = ?, updated_at = ?
       WHERE application_id = ?`,
      [reason, now, appRow.application_id]
    );

    return res.json({
      message: "Application rejected.",
      applicationId: appRow.application_id,
      status: "Rejected",
      rejectionReason: reason,
      updatedAt: now
    });
  } catch (err) {
    return next(err);
  }
});

// GET /api/admin/certificates
router.get("/certificates", async (req, res, next) => {
  try {
    const rows = await getAll(
      `SELECT certificate_id, application_id, name, phone, city, state, issued_on, status, revoked_at, revocation_reason
       FROM certificates
       ORDER BY id DESC`
    );

    return res.json({
      certificates: rows.map((r) => ({
        certificateId: r.certificate_id,
        applicationId: r.application_id,
        name: r.name,
        phone: r.phone,
        city: r.city,
        state: r.state,
        issuedOn: r.issued_on,
        status: r.status,
        revokedAt: r.revoked_at,
        revocationReason: r.revocation_reason
      }))
    });
  } catch (err) {
    return next(err);
  }
});

// POST /api/admin/certificates/:certificateId/revoke
router.post("/certificates/:certificateId/revoke", async (req, res, next) => {
  try {
    const formattedId = normalizeId(req.params.certificateId, "CERT");
    const certRow = await getRow(
      `SELECT * FROM certificates
       WHERE UPPER(certificate_id) = UPPER(?) OR UPPER(certificate_id) = UPPER(?)`,
      [req.params.certificateId.trim(), formattedId]
    );

    if (!certRow) {
      return res.status(404).json({ error: "Certificate not found." });
    }

    if (certRow.status === "Revoked") {
      return res.status(409).json({ error: "Certificate is already revoked." });
    }

    const now = new Date().toISOString();
    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : null;

    await runQuery(
      `UPDATE certificates
       SET status = 'Revoked', revoked_at = ?, revocation_reason = ?
       WHERE certificate_id = ?`,
      [now, reason, certRow.certificate_id]
    );

    return res.json({
      message: "Certificate revoked.",
      certificateId: certRow.certificate_id,
      status: "Revoked",
      revokedAt: now,
      revocationReason: reason
    });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;