module github.com/dokkimi/dokkimi/services/db-proxy/mongo

go 1.26.0

require (
	github.com/dokkimi/dokkimi/services/db-proxy/shared v0.0.0
	github.com/golang/snappy v1.0.0
	github.com/klauspost/compress v1.20.5
	go.mongodb.org/mongo-driver/v2 v2.2.0
)

replace github.com/dokkimi/dokkimi/services/db-proxy/shared => ../shared

require (
	github.com/xdg-go/pbkdf2 v1.0.0 // indirect
	github.com/xdg-go/scram v1.1.2 // indirect
	github.com/xdg-go/stringprep v1.0.4 // indirect
	github.com/youmark/pkcs8 v0.0.0-20240726163527-a2c0da244d78 // indirect
	golang.org/x/crypto v0.59.0 // indirect
	golang.org/x/sync v0.25.0 // indirect
	golang.org/x/text v0.44.0 // indirect
)
