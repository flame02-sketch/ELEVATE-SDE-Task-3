const express = require("express");
const { runQuery, getRow } = require("../db");

const router = express.Router();

const ALLOWED_GENDERS = ["Male", "Female", "Other"];

function normalizeId(rawId, prefix) {
  if (!rawId || typeof rawId !== "string") return null;
  const cleaned = rawId.trim().toUpperCase().replace(/^#/, "");
  if (cleaned.startsWith(`${prefix}-`)) {
    return `#${cleaned}`;
  }
  return `#${prefix}-${cleaned}`;
}

async function generateNextApplicationId() {
  const row = await getRow("SELECT COUNT(*) AS count FROM applications");
  const nextNum = (row ? row.count : 0) + 1;
  return `#APP-${String(nextNum).padStart(4, "0")}`;
}

function validateRequestPayload(body) {
  const errors = [];
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const phone = typeof body.phone === "string" ? body.phone.trim() : "";
  const gender = typeof body.gender === "string" ? body.gender.trim() : "";
  const city = typeof body.city === "string" ? body.city.trim() : "";
  const state = typeof body.state === "string" ? body.state.trim() : "";

  if (!name) errors.push("Name is required.");
  if (!phone || !/^[0-9+\-\s()]{7,15}$/.test(phone)) {
    errors.push("A valid phone number is required.");
  }
  if (!gender || !ALLOWED_GENDERS.includes(gender)) {
    errors.push(`Gender must be one of: ${ALLOWED_GENDERS.join(", ")}.`);
  }
  if (!city) errors.push("City is required.");
  if (!state) errors.push("State is required.");

  return {
    errors,
    data: { name, phone, gender, city, state }
  };
}

// POST /api/applications - Submit certificate request
router.post("/applications", async (req, res, next) => {
  try {
    const { errors, data } = validateRequestPayload(req.body || {});
    if (errors.length > 0) {
      return res.status(400).json({ error: "Validation failed", details: errors });
    }

    const applicationId = await generateNextApplicationId();
    const now = new Date().toISOString();

    await runQuery(
      `INSERT INTO applications
        (application_id, name, phone, gender, city, state, status, submitted_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'Pending', ?, ?)`,
      [applicationId, data.name, data.phone, data.gender, data.city, data.state, now, now]
    );

    return res.status(201).json({
      message: "Application submitted successfully!",
      applicationId,
      status: "Pending",
      submittedAt: now
    });
  } catch (err) {
    return next(err);
  }
});

// GET /api/applications/:applicationId - Track application status
router.get("/applications/:applicationId", async (req, res, next) => {
  try {
    const formattedId = normalizeId(req.params.applicationId, "APP");
    const appRow = await getRow(
      `SELECT application_id, name, status, submitted_at, rejection_reason
       FROM applications
       WHERE UPPER(application_id) = UPPER(?) OR UPPER(application_id) = UPPER(?)`,
      [req.params.applicationId.trim(), formattedId]
    );

    if (!appRow) {
      return res.status(404).json({ error: "Application not found." });
    }

    return res.json({
      applicationId: appRow.application_id,
      name: appRow.name,
      status: appRow.status,
      submittedDate: appRow.submitted_at,
      rejectionReason: appRow.rejection_reason || null
    });
  } catch (err) {
    return next(err);
  }
});

// GET /api/certificates/:certificateId - Public certificate verification
router.get("/certificates/:certificateId", async (req, res, next) => {
  try {
    const formattedId = normalizeId(req.params.certificateId, "CERT");
    const certRow = await getRow(
      `SELECT certificate_id, name, phone, city, state, issued_on, status, revoked_at
       FROM certificates
       WHERE UPPER(certificate_id) = UPPER(?) OR UPPER(certificate_id) = UPPER(?)`,
      [req.params.certificateId.trim(), formattedId]
    );

    if (!certRow) {
      return res.status(404).json({
        status: "Not Found",
        error: "Certificate not found."
      });
    }

    return res.json({
      certificateId: certRow.certificate_id,
      name: certRow.name,
      phone: certRow.phone,
      city: certRow.city,
      state: certRow.state,
      issuedOn: certRow.issued_on,
      status: certRow.status,
      revokedAt: certRow.revoked_at || null
    });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;