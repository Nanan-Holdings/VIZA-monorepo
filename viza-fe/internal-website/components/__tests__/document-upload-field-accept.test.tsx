import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";
import { DocumentUploadField } from "@/components/ui/document-upload-field";

function renderField(onFileSelected = vi.fn()) {
  render(
    <DocumentUploadField
      status="missing"
      statusLabel="Missing"
      dropLabel="Drop file or browse"
      acceptHint="JPG or PNG · Up to 50 MB"
      removeLabel="Remove file"
      accept=".jpg,.jpeg,.png"
      rejectedFileTypeMessage="不支持该文件格式。此处仅接受 JPG、PNG。"
      inputAriaLabel="Choose photo"
      onFileSelected={onFileSelected}
    />
  );
  return onFileSelected;
}

function dropFile(file: File) {
  fireEvent.drop(screen.getByRole("button", { name: "Choose photo" }), {
    dataTransfer: { files: [file] },
  });
}

describe("DocumentUploadField accept enforcement", () => {
  test("rejects a dropped file outside the accept list with the given message", () => {
    const onFileSelected = renderField();

    dropFile(new File(["%PDF-"], "statement.pdf", { type: "application/pdf" }));

    expect(onFileSelected).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe("不支持该文件格式。此处仅接受 JPG、PNG。");
  });

  test("accepts a dropped file in the accept list and clears the rejection", () => {
    const onFileSelected = renderField();

    dropFile(new File(["x"], "statement.pdf", { type: "application/pdf" }));
    const photo = new File(["x"], "photo.JPG", { type: "image/jpeg" });
    dropFile(photo);

    expect(onFileSelected).toHaveBeenCalledWith(photo);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  test("also rejects an 'All files' pick from the file dialog", () => {
    const onFileSelected = renderField();
    const input = screen.getByLabelText("Choose photo", { selector: "input" });

    fireEvent.change(input, { target: { files: [new File(["x"], "itinerary.docx")] } });

    expect(onFileSelected).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toBeTruthy();
  });
});
