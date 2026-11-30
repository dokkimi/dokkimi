package main

import (
	"bytes"
	"image"
	"image/color"
	"image/draw"
	"image/png"
	"os"
	"path/filepath"
	"testing"
)

// A 200x100 white image, with a magenta block where one is given
func matcherPng(t *testing.T, block *image.Rectangle) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 200, 100))
	draw.Draw(img, img.Bounds(), image.White, image.Point{}, draw.Src)
	if block != nil {
		draw.Draw(img, *block, &image.Uniform{color.RGBA{255, 0, 255, 255}}, image.Point{}, draw.Src)
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

// Before, the images were never copied into pixmatch, so every capture
// matched its baseline
func TestVisualMatcher_ComparesPixels(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "page.png"), matcherPng(t, nil), 0o644); err != nil {
		t.Fatal(err)
	}
	vm := NewVisualMatcher(dir)
	zero := 0.0
	block := image.Rect(50, 20, 90, 60) // 8% of the image
	tiny := image.Rect(0, 0, 2, 2)      // 0.02% of the image

	if r := vm.Match("page", matcherPng(t, nil), &UIScreenshotMatch{Threshold: &zero}, nil); r.Verdict != "pass" {
		t.Errorf("identical: verdict %q, want pass", r.Verdict)
	}

	changed := matcherPng(t, &block)
	r := vm.Match("page", changed, &UIScreenshotMatch{}, nil)
	if r.Verdict != "fail" {
		t.Fatalf("changed: verdict %q, want fail", r.Verdict)
	}
	// The diff is its own image, not the capture
	diff, err := png.Decode(bytes.NewReader(r.DiffPng))
	if err != nil {
		t.Fatalf("diff is not a PNG: %v", err)
	}
	if diff.Bounds().Dx() != 200 || diff.Bounds().Dy() != 100 {
		t.Errorf("diff is %v, want 200x100", diff.Bounds().Size())
	}
	if bytes.Equal(r.DiffPng, changed) {
		t.Error("diff is the capture")
	}

	ignored := []BoundingBox{{X: 50, Y: 20, Width: 40, Height: 40}}
	if r := vm.Match("page", changed, &UIScreenshotMatch{Threshold: &zero}, ignored); r.Verdict != "pass" {
		t.Errorf("change inside an ignored region: verdict %q, want pass", r.Verdict)
	}

	if r := vm.Match("page", matcherPng(t, &tiny), &UIScreenshotMatch{}, nil); r.Verdict != "pass" {
		t.Errorf("change under the default threshold: verdict %q, want pass", r.Verdict)
	}
}
