package main

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/rsa"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/pem"
	"io"
	"math/big"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// newCA makes a CA like the one Dokkimi mounts into the interceptor.
func newCA(t *testing.T) (*x509.Certificate, *rsa.PrivateKey) {
	t.Helper()
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	template := &x509.Certificate{
		SerialNumber:          big.NewInt(1),
		Subject:               pkix.Name{CommonName: "Dokkimi Test CA"},
		NotBefore:             time.Now().Add(-time.Hour),
		NotAfter:              time.Now().Add(time.Hour),
		KeyUsage:              x509.KeyUsageCertSign,
		BasicConstraintsValid: true,
		IsCA:                  true,
	}
	der, err := x509.CreateCertificate(rand.Reader, template, template, &key.PublicKey, key)
	if err != nil {
		t.Fatal(err)
	}
	cert, err := x509.ParseCertificate(der)
	if err != nil {
		t.Fatal(err)
	}
	return cert, key
}

// An HTTPS request from the service reaches the handler: the interceptor
// presents a certificate for the host the service asked for, signed by the
// CA the service trusts. A host's certificate is made once and reused.
func TestNewTLSServer_ServesACertificateForTheRequestedHost(t *testing.T) {
	caCert, caKey := newCA(t)
	server, cache := NewTLSServer("", caCert, caKey, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		io.WriteString(w, "intercepted "+r.Host+r.URL.Path)
	}))
	defer cache.Stop()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	go server.Serve(tls.NewListener(ln, server.TLSConfig))
	defer server.Close()

	roots := x509.NewCertPool()
	roots.AddCert(caCert)
	get := func(host string) (string, *x509.Certificate) {
		t.Helper()
		client := &http.Client{Timeout: 5 * time.Second, Transport: &http.Transport{
			TLSClientConfig: &tls.Config{RootCAs: roots, ServerName: host},
		}}
		req, _ := http.NewRequest("GET", "https://"+ln.Addr().String()+"/v1/charges", nil)
		req.Host = host
		resp, err := client.Do(req)
		if err != nil {
			t.Fatalf("%s: %v", host, err)
		}
		defer resp.Body.Close()
		body, _ := io.ReadAll(resp.Body)
		return string(body), resp.TLS.PeerCertificates[0]
	}

	body, first := get("api.stripe.com")
	if body != "intercepted api.stripe.com/v1/charges" {
		t.Errorf("got %q", body)
	}
	if _, again := get("api.stripe.com"); again.SerialNumber.Cmp(first.SerialNumber) != 0 {
		t.Error("a second connection got a new certificate")
	}
	if _, other := get("api.github.com"); other.Subject.CommonName != "api.github.com" {
		t.Errorf("api.github.com got a certificate for %q", other.Subject.CommonName)
	}
}

// A certificate for an IP address names the IP, so a client verifying the
// IP accepts it.
func TestGenerateLeafCert_IPAddress(t *testing.T) {
	caCert, caKey := newCA(t)
	leaf, err := generateLeafCert("10.0.0.5", caCert, caKey)
	if err != nil {
		t.Fatal(err)
	}
	roots := x509.NewCertPool()
	roots.AddCert(caCert)
	if _, err := leaf.Leaf.Verify(x509.VerifyOptions{Roots: roots, DNSName: "10.0.0.5"}); err != nil {
		t.Errorf("not valid for 10.0.0.5: %v", err)
	}
	if _, err := leaf.Leaf.Verify(x509.VerifyOptions{Roots: roots, DNSName: "10.0.0.6"}); err == nil {
		t.Error("valid for another IP")
	}
}

// An expired entry is not served from the cache.
func TestCertCache_ExpiredEntry(t *testing.T) {
	c := &CertCache{entries: map[string]certEntry{
		"old.example.com":   {cert: &tls.Certificate{}, expiresAt: time.Now().Add(-time.Second)},
		"fresh.example.com": {cert: &tls.Certificate{}, expiresAt: time.Now().Add(time.Hour)},
	}}
	if c.Get("old.example.com") != nil || c.Get("missing.example.com") != nil {
		t.Error("served an expired or missing entry")
	}
	if c.Get("fresh.example.com") == nil {
		t.Error("didn't serve a fresh entry")
	}
}

func TestLoadCA(t *testing.T) {
	caCert, caKey := newCA(t)
	ecKey, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	pkcs8, _ := x509.MarshalPKCS8PrivateKey(caKey)
	ecPKCS8, _ := x509.MarshalPKCS8PrivateKey(ecKey)
	certPEM := pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: caCert.Raw})

	dir := t.TempDir()
	write := func(name string, data []byte) string {
		p := filepath.Join(dir, name)
		if err := os.WriteFile(p, data, 0o600); err != nil {
			t.Fatal(err)
		}
		return p
	}
	cert := write("ca.crt", certPEM)
	missing := filepath.Join(dir, "missing")

	for _, tc := range []struct {
		name, certPath, keyPath, wantErr string
	}{
		{"PKCS8 key", cert, write("pkcs8.key", pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: pkcs8})), ""},
		{"PKCS1 key", cert, write("pkcs1.key", pem.EncodeToMemory(&pem.Block{Type: "RSA PRIVATE KEY", Bytes: x509.MarshalPKCS1PrivateKey(caKey)})), ""},
		{"EC key", cert, write("ec.key", pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: ecPKCS8})), "not RSA"},
		{"no cert file", missing, write("k1.key", pkcs8), "read CA cert"},
		{"no key file", cert, missing, "read CA key"},
		{"cert not PEM", write("bad.crt", []byte("not a certificate")), write("k2.key", pkcs8), "decode CA cert"},
		{"key not PEM", cert, write("bad.key", []byte("not a key")), "decode CA key"},
		{"key PEM of garbage", cert, write("garbage.key", pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: []byte("garbage")})), "not PKCS8 or PKCS1"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			gotCert, gotKey, err := loadCA(tc.certPath, tc.keyPath)
			if tc.wantErr == "" {
				if err != nil || !gotCert.Equal(caCert) || !gotKey.Equal(caKey) {
					t.Errorf("got %v, want the CA and its key", err)
				}
				return
			}
			if err == nil || !strings.Contains(err.Error(), tc.wantErr) {
				t.Errorf("got %v, want an error containing %q", err, tc.wantErr)
			}
		})
	}
}
