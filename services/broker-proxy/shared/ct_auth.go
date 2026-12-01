package shared

import (
	"net/http"
	"os"
)

// ctToken is this sidecar's instance token, set by Control Tower in
// DOKKIMI_TOKEN. It lets the sidecar call Control Tower's sidecar routes for
// its own instance only.
var ctToken = os.Getenv("DOKKIMI_TOKEN")

// setCTAuth adds the instance token to a request bound for Control Tower.
// Only Control Tower's requests get it: never the test agent's, and never
// traffic proxied for the service under test.
func setCTAuth(req *http.Request) {
	if ctToken != "" {
		req.Header.Set("Authorization", "Bearer "+ctToken)
	}
}
