export interface VttValidationResult {
  valid: boolean;
  error?: string;
}

export class VttValidator {
  public static readonly MAX_FILE_SIZE = 5 * 1024 * 1024; // 5 MB

  /**
   * Validate filename, extension and prevent directory traversal.
   */
  public static validateFilename(filename: string): VttValidationResult {
    if (!filename || typeof filename !== 'string') {
      return { valid: false, error: 'Filename is required' };
    }

    const trimmed = filename.trim();
    if (trimmed.includes('..') || trimmed.includes('/') || trimmed.includes('\\')) {
      return { valid: false, error: 'Path traversal detected in filename' };
    }

    if (!trimmed.toLowerCase().endsWith('.vtt')) {
      return { valid: false, error: 'Invalid file extension. Only .vtt files are permitted' };
    }

    // Must have safe alphanumeric/underscore/dash/period characters
    const base = trimmed.substring(0, trimmed.length - 4);
    if (!base || !/^[a-zA-Z0-9_\-\.]+$/.test(base)) {
      return { valid: false, error: 'Filename contains invalid characters' };
    }

    return { valid: true };
  }

  /**
   * Validate WebVTT content buffer and size.
   */
  public static validateContent(content: Buffer | string): VttValidationResult {
    const size = Buffer.isBuffer(content) ? content.length : Buffer.byteLength(content, 'utf8');
    if (size === 0) {
      return { valid: false, error: 'Subtitle file is empty' };
    }
    if (size > this.MAX_FILE_SIZE) {
      return { valid: false, error: `Subtitle file exceeds maximum size limit of ${this.MAX_FILE_SIZE / (1024 * 1024)}MB` };
    }

    let text = Buffer.isBuffer(content) ? content.toString('utf8') : content;
    // Strip BOM if present
    if (text.charCodeAt(0) === 0xfeff) {
      text = text.slice(1);
    }

    const trimmed = text.trimStart();
    // WebVTT specification: Must start with "WEBVTT" followed by whitespace, newline, or header text
    if (!trimmed.startsWith('WEBVTT')) {
      return { valid: false, error: 'Malformed WebVTT: Missing required "WEBVTT" signature header' };
    }

    // Verify character immediately after WEBVTT is space, tab, newline or EOF
    const afterSig = trimmed.slice(6, 7);
    if (afterSig && !/[\s\r\n\t]/.test(afterSig)) {
      return { valid: false, error: 'Malformed WebVTT: Invalid signature header format' };
    }

    return { valid: true };
  }

  /**
   * Validate both filename and content.
   */
  public static validate(filename: string, content: Buffer | string): VttValidationResult {
    const filenameRes = this.validateFilename(filename);
    if (!filenameRes.valid) return filenameRes;
    return this.validateContent(content);
  }
}
