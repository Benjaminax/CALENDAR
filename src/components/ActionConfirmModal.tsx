import React, { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

interface ActionConfirmModalProps {
  title: string;
  description: ReactNode;
  confirmationText?: string;
  inputLabel?: string;
  inputPlaceholder?: string;
  requireInput?: boolean;
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
  onConfirm: (inputValue: string) => void;
  onCancel: () => void;
}

export default function ActionConfirmModal({
  title,
  description,
  confirmationText,
  inputLabel,
  inputPlaceholder,
  requireInput = false,
  confirmLabel,
  cancelLabel = "Cancel",
  danger = true,
  onConfirm,
  onCancel,
}: ActionConfirmModalProps) {
  const [inputValue, setInputValue] = useState("");

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onCancel]);

  const canConfirm = confirmationText
    ? inputValue === confirmationText
    : requireInput
      ? inputValue.trim().length > 0
      : true;

  const confirm = () => {
    if (canConfirm) onConfirm(inputValue);
  };

  return createPortal(
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
    >
      <div
        className="modal-dialog action-confirm-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="action-confirm-title"
      >
        <div className="modal-header">
          <h3 id="action-confirm-title">{title}</h3>
          <button type="button" className="close-btn" aria-label={cancelLabel} onClick={onCancel}>
            ×
          </button>
        </div>
        <div className="modal-body">
          <div>{description}</div>
          {(confirmationText || inputLabel) && (
            <label className="action-confirm-field">
              <span>{inputLabel ?? "Confirmation text"}</span>
              {confirmationText && (
                <small>
                  Type <code>{confirmationText}</code> to continue.
                </small>
              )}
              <input
                autoFocus
                className="modal-select-input"
                value={inputValue}
                placeholder={inputPlaceholder}
                onChange={(event) => setInputValue(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    confirm();
                  }
                }}
              />
            </label>
          )}
        </div>
        <div className="modal-footer">
          <button type="button" className="spreadsheet-btn" onClick={onCancel}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className={`spreadsheet-btn ${danger ? "spreadsheet-btn--danger" : "spreadsheet-btn--primary"}`}
            onClick={confirm}
            disabled={!canConfirm}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
